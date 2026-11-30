"""Permission passport checker (gpassport.v1), in Python: the same steps and
refusal codes as packages/sdk/src/passport.ts (shared vectors:
packages/sdk/src/__fixtures__/gpassport-v1-vectors.json).

verify_passport() answers {"valid": True, "claims": ...} or
{"valid": False, "reasonCode": ...} and never raises on bad input. Steps,
first failure wins: parse, key, signature, audience, time, request binding,
amount, replay. One dependency: `cryptography`.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import ipaddress
import json
import re
import threading
import time
from typing import Any, Callable, Dict, Iterable, Mapping, Optional, Sequence, Union
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

PASSPORT_FORMAT = "gpassport.v1"
PASSPORT_DOMAIN = "odingard.guardian.passport.v1"
PASSPORT_BINDING_DOMAIN = "odingard.guardian.passport-binding.v1"
PASSPORT_KEYS_FORMAT = "gpassport-keys.v1"
PASSPORT_MAX_LIFETIME_MS = 10 * 60_000
PASSPORT_DEFAULT_SKEW_MS = 60_000
MAX_SAFE_INTEGER = 2**53 - 1

UNBOUND_HEADERS = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "cookie",
        "guardian-passport",
        "guardian-passport-headers",
        "content-digest",
        "signature",
        "signature-input",
        "host",
        "content-length",
        "connection",
        "keep-alive",
        "transfer-encoding",
        "te",
        "upgrade",
        "accept-encoding",
        "user-agent",
        "x-forwarded-for",
        "x-forwarded-host",
        "x-forwarded-proto",
        "forwarded",
        "via",
        "cdn-loop",
    }
)

_FIELDS = {"v", "pid", "iss", "kid", "aud", "iat", "exp", "act", "bind", "amt", "basis", "hv"}
_B64URL = re.compile(r"^[A-Za-z0-9_-]+$")
_PID = re.compile(r"^gpp_[A-Za-z0-9_-]{8,128}$")
_KID = re.compile(r"^gpkey_[0-9a-f]{32}$")
_BIND = re.compile(r"^[0-9a-f]{64}$")
_CURRENCY = re.compile(r"^[A-Z]{3}$")


def _no(reason: str) -> Dict[str, Any]:
    return {"valid": False, "reasonCode": reason}


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _b64url(text: Any) -> Optional[bytes]:
    if not isinstance(text, str) or not _B64URL.match(text):
        return None
    try:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (binascii.Error, ValueError):
        return None
    if base64.urlsafe_b64encode(raw).rstrip(b"=").decode() != text:
        return None
    return raw


def _whole(value: Any) -> bool:
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _https_origin(value: Any) -> bool:
    if not isinstance(value, str) or len(value) > 512:
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and value == f"https://{parts.netloc.lower()}"
        and parts.path == ""
        and not parts.query
        and not parts.fragment
        and "@" not in parts.netloc
    )


def _origin_of(url: str) -> Optional[str]:
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if parts.scheme != "https" or not parts.hostname:
        return None
    port = parts.port
    host = parts.hostname
    if ":" in host:
        try:
            ip = ipaddress.IPv6Address(host)
        except ValueError:
            return None
        if ip.ipv4_mapped is not None:
            n = int(ip.ipv4_mapped)
            host = f"[::ffff:{n >> 16:x}:{n & 0xFFFF:x}]"
        else:
            host = f"[{ip.compressed}]"
    return f"https://{host}" if port in (None, 443) else f"https://{host}:{port}"


def content_digest(body: str) -> str:
    digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode()
    return f"sha-256=:{digest}:"


def _header_items(headers: Union[Mapping[str, str], Sequence[Any]]) -> list:
    if isinstance(headers, Mapping):
        return [(str(k), str(v)) for k, v in headers.items()]
    out = []
    for item in headers:
        if isinstance(item, Mapping):
            out.append((str(item["name"]), str(item["value"])))
        else:
            out.append((str(item[0]), str(item[1])))
    return out


PASSPORT_HEADERS_HEADER = "guardian-passport-headers"
_HEADER_NAME = re.compile(r"^[a-z0-9!#$%&'*+.^_`|~-]+$")
_MAX_LISTED_HEADERS = 64


_TRANSPORT_ADDED = frozenset(
    {
        "accept-language",
        "sec-fetch-mode",
        "sec-fetch-site",
        "sec-fetch-dest",
        "sec-fetch-user",
        "priority",
        "pragma",
        "cache-control",
    }
)


def _transport_added(name: str, value: str, has_body: bool) -> bool:
    return (
        name in UNBOUND_HEADERS
        or name in _TRANSPORT_ADDED
        or name.startswith("sec-ch-")
        or (name == "accept" and value.strip() == "*/*")
        or (has_body and name == "content-type" and value.strip().lower() == "text/plain;charset=utf-8")
    )


def _listed_names(value: str) -> Optional[list]:
    trimmed = value.strip()
    if trimmed == "":
        return []
    names = [n.strip() for n in trimmed.split(",")]
    if (
        len(names) > _MAX_LISTED_HEADERS
        or len(set(names)) != len(names)
        or any(not _HEADER_NAME.match(n) or n in UNBOUND_HEADERS for n in names)
    ):
        return None
    return names


def bound_header_items(
    headers: Any, bound_headers: Optional[Sequence[str]] = None, has_body: bool = False
) -> Optional[list]:
    """The headers a receiver binds; same rules as the TypeScript checker."""
    items = _header_items(headers)
    if bound_headers is not None:
        allow = {h.lower() for h in bound_headers}
        return [(n, v) for n, v in items if n.lower() in allow]
    listed = [v for n, v in items if n.lower() == PASSPORT_HEADERS_HEADER]
    if len(listed) > 1:
        return None
    if not listed:
        return [(n, v) for n, v in items if n.lower() not in UNBOUND_HEADERS]
    names = _listed_names(listed[0])
    if names is None:
        return None
    named = set(names)
    if any(n.lower() not in named and not _transport_added(n.lower(), v, has_body) for n, v in items):
        return None
    out = []
    for name in names:
        found = [(n, v) for n, v in items if n.lower() == name]
        if len(found) != 1:
            return None
        out.append(found[0])
    return out


def passport_binding(method: str, target_uri: str, headers: Iterable, digest: Optional[str]) -> str:
    sent: Dict[str, str] = {}
    for name, value in headers:
        sent[name.lower()] = value.strip()
    ordered = [{"name": n, "value": sent[n]} for n in sorted(sent)]
    return hashlib.sha256(
        canonical_json(
            {
                "domain": PASSPORT_BINDING_DOMAIN,
                "act": "api.request",
                "method": method,
                "targetUri": target_uri,
                "headers": ordered,
                "contentDigest": digest,
            }
        ).encode("utf-8")
    ).hexdigest()


def passport_key_id(x: str) -> str:
    raw = _b64url(x) or b""
    return "gpkey_" + hashlib.sha256(raw).hexdigest()[:32]


def _read_claims(c: Any) -> bool:
    if not isinstance(c, dict) or any(k not in _FIELDS for k in c):
        return False
    if c.get("v") != PASSPORT_FORMAT or c.get("act") != "api.request":
        return False
    if not isinstance(c.get("pid"), str) or not _PID.match(c["pid"]):
        return False
    if not isinstance(c.get("iss"), str) or not 0 < len(c["iss"]) <= 255:
        return False
    if not isinstance(c.get("kid"), str) or not _KID.match(c["kid"]):
        return False
    if not _https_origin(c.get("aud")):
        return False
    if not _whole(c.get("iat")) or not _whole(c.get("exp")) or c["exp"] <= c["iat"]:
        return False
    if c["exp"] - c["iat"] > PASSPORT_MAX_LIFETIME_MS:
        return False
    if not isinstance(c.get("bind"), str) or not _BIND.match(c["bind"]):
        return False
    if c.get("basis") not in ("standing", "mission", "approved"):
        return False
    if c.get("hv") not in ("passkey", "session"):
        return False
    if "amt" in c:
        amt = c["amt"]
        if (
            not isinstance(amt, dict)
            or set(amt) != {"valueCents", "currency"}
            or not _whole(amt["valueCents"])
            or not isinstance(amt["currency"], str)
            or not _CURRENCY.match(amt["currency"])
        ):
            return False
    return True


def parse_passport(compact: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(compact, str) or len(compact) > 4096:
        return None
    parts = compact.split(".")
    if len(parts) != 3 or parts[0] != "gp1":
        return None
    claim_bytes = _b64url(parts[1])
    signature = _b64url(parts[2])
    if claim_bytes is None or signature is None or len(signature) != 64:
        return None
    try:
        text = claim_bytes.decode("utf-8")
        claims = json.loads(text)
    except (UnicodeDecodeError, ValueError):
        return None
    if not _read_claims(claims) or canonical_json(claims) != text:
        return None
    return {"claims": claims, "signature": signature}


def _find_key(keys: Any, kid: str) -> Optional[bytes]:
    if isinstance(keys, dict):
        if keys.get("format") != PASSPORT_KEYS_FORMAT:
            return None
        keys = keys.get("keys")
    if not isinstance(keys, list):
        return None
    for key in keys:
        if not isinstance(key, dict) or key.get("kty") != "OKP" or key.get("crv") != "Ed25519":
            continue
        if key.get("kid") != kid or key.get("state", "active") not in ("active", "retiring"):
            continue
        raw = _b64url(key.get("x"))
        if raw is None or len(raw) != 32 or passport_key_id(key["x"]) != kid:
            continue
        return raw
    return None


def _received(headers: Any, wanted: str) -> Optional[str]:
    found = [v.strip() for n, v in _header_items(headers) if n.lower() == wanted]
    return found[0] if len(found) == 1 else None


def verify_passport(
    compact: Any,
    *,
    keys: Any,
    audience: str,
    request: Mapping[str, Any],
    first_use: Callable[[str, int], bool],
    now_ms: int,
    expected_amount: Optional[Mapping[str, Any]] = None,
    skew_ms: int = PASSPORT_DEFAULT_SKEW_MS,
    bound_headers: Optional[Sequence[str]] = None,
    issuers: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """`first_use(pid, expires_ms)` records the id and is True only the first time."""
    try:
        if not _https_origin(audience) or first_use is None:
            return _no("VERIFIER_MISCONFIGURED")
        parsed = parse_passport(compact)
        if parsed is None:
            return _no("MALFORMED_PASSPORT")
        claims = parsed["claims"]
        x = _find_key(keys, claims["kid"])
        if x is None:
            return _no("UNKNOWN_KEY")
        signing = canonical_json({"domain": PASSPORT_DOMAIN, "passport": claims}).encode("utf-8")
        try:
            Ed25519PublicKey.from_public_bytes(x).verify(parsed["signature"], signing)
        except (InvalidSignature, ValueError):
            return _no("SIGNATURE_INVALID")
        if issuers is not None and claims["iss"] not in issuers:
            return _no("UNKNOWN_KEY")
        if claims["aud"] != audience:
            return _no("WRONG_AUDIENCE")
        if not _whole(skew_ms) or skew_ms > PASSPORT_MAX_LIFETIME_MS:
            return _no("VERIFIER_MISCONFIGURED")
        if now_ms >= claims["exp"] + skew_ms:
            return _no("EXPIRED")
        if now_ms + skew_ms < claims["iat"]:
            return _no("NOT_YET_VALID")

        target = str(request["targetUri"])
        if _origin_of(target) != audience:
            return _no("REQUEST_MISMATCH")
        headers = request.get("headers", {})
        body = request.get("body")
        digest = None
        if body is not None:
            digest = content_digest(body)
            sent = _received(headers, "content-digest")
            if sent is not None and sent != digest:
                return _no("REQUEST_MISMATCH")
        bound = bound_header_items(headers, bound_headers, body is not None)
        if bound is None:
            return _no("REQUEST_MISMATCH")
        if passport_binding(str(request["method"]).upper(), target, bound, digest) != claims["bind"]:
            return _no("REQUEST_MISMATCH")

        amt = claims.get("amt")
        if amt is not None or expected_amount is not None:
            if amt is None or expected_amount is None:
                return _no("AMOUNT_MISMATCH")
            if amt["currency"] != str(expected_amount["currency"]).upper():
                return _no("CURRENCY_MISMATCH")
            if amt["valueCents"] != expected_amount["valueCents"]:
                return _no("AMOUNT_MISMATCH")
        if first_use(claims["pid"], claims["exp"] + skew_ms) is not True:
            return _no("REPLAYED")
        return {"valid": True, "claims": claims}
    except Exception:  # noqa: BLE001 - any doubt is a refusal
        return _no("VERIFIER_MISCONFIGURED")


def memory_replay_store(
    now: Callable[[], float] = lambda: time.time() * 1000,
) -> Callable[[str, int], bool]:
    seen: Dict[str, int] = {}

    lock = threading.Lock()

    def first_use(pid: str, expires_ms: int) -> bool:
        with lock:
            if pid in seen:
                return False
            at = now()
            for old in [k for k, until in seen.items() if until <= at]:
                del seen[old]
            seen[pid] = expires_ms
            return True

    return first_use

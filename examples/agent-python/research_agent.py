#!/usr/bin/env python3
"""
Example external AI agent (Python, standard library only) that buys the data it lacks through QCart.

The agent works on its own task (a market brief), realises it has no market data, asks QCart to buy it
(tUSD8 on QDay Aevum Testnet, chosen and paid autonomously within the owner's rules), then continues its workflow.

    QCART_API_KEY=qc_sk_... python3 research_agent.py "Brief me on SOL and ETH"

Optional: QCART_API_URL (default http://localhost:4000), QCART_SIGNING_SECRET (HMAC request
signing), QCART_SIMULATE=1 (no blockchain transaction).
"""
import hashlib
import hmac
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

API = os.environ.get("QCART_API_URL", "http://localhost:4000").rstrip("/")
_here = os.path.dirname(os.path.abspath(__file__))
CRED_FILE = os.environ.get("QCART_CREDENTIALS_FILE", os.path.join(_here, "..", "..", "apps", "server", ".data", "demo-agent.json"))
_file = json.load(open(CRED_FILE)) if os.path.exists(CRED_FILE) else {}
API_KEY = os.environ.get("QCART_API_KEY") or _file.get("api_key")
SIGNING_SECRET = os.environ.get("QCART_SIGNING_SECRET")
SIMULATE = os.environ.get("QCART_SIMULATE") == "1"
KNOWN = ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX"]


def log(step, msg):
    print(f"[research-agent.py] {step:<9} {msg}", flush=True)


def call(method, route, body=None):
    """Minimal QCart REST client with optional HMAC request signing."""
    raw = "" if body is None else json.dumps(body, separators=(",", ":"))
    headers = {"authorization": f"Bearer {API_KEY}"}
    if body is not None:
        headers["content-type"] = "application/json"
    if SIGNING_SECRET:
        ts = str(int(time.time()))
        headers["x-qcart-timestamp"] = ts
        headers["x-qcart-signature"] = hmac.new(SIGNING_SECRET.encode(), f"{ts}.{raw}".encode(), hashlib.sha256).hexdigest()
    req = urllib.request.Request(f"{API}{route}", data=raw.encode() if body is not None else None, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        payload = json.loads(e.read().decode() or "{}")
        if e.code == 409:
            return payload
        err = payload.get("error", {})
        raise RuntimeError(f"{err.get('code', e.code)}: {err.get('message', 'request failed')}")


def plan(task):
    """Decide which external data the task needs (this agent has none of its own)."""
    up = task.upper()
    assets = [a for a in KNOWN if re.search(rf"\b{a}\b", up)]
    if "BITCOIN" in up and "BTC" not in assets:
        assets.append("BTC")
    if "ETHEREUM" in up and "ETH" not in assets:
        assets.append("ETH")
    currency = "EUR" if re.search(r"\bEUR\b|€", task, re.I) else "USD"
    return [{"capability": "market_data", "input": {"asset": a, "currency": currency}} for a in (assets or ["BTC"])]


def main():
    if not API_KEY:
        sys.exit("Set QCART_API_KEY (QCart → My Agents → credentials)")
    task = " ".join(sys.argv[1:]) or "Brief me on SOL and ETH momentum today."
    log("task", task)
    me = call("GET", "/v1/agent/me")
    log("connect", f'authenticated as "{me["agent"]["name"]}"')
    needs = plan(task)
    log("plan", "no market data of my own; need: " + ", ".join(n["input"]["asset"] for n in needs))
    budget = call("GET", "/v1/budget")
    log("budget", f'{budget["remaining"]} tUSD8 remaining')

    task_hash = hashlib.sha256(task.encode()).hexdigest()[:12]
    data, receipts, gaps = {}, [], []
    for need in needs:
        asset = need["input"]["asset"]
        p = call("POST", "/v1/purchases", {
            **need,
            "max_budget": os.environ.get("MAX_BUDGET_PER_PURCHASE", "0.50"),
            "optimization": "best_value",
            "idempotency_key": f"py-{task_hash}-{asset}-{time.strftime('%Y%m%d%H')}",
            "simulate": SIMULATE,
        })
        if p["status"] == "completed":
            data[asset] = p["result"]
            sel = p.get("selected_provider") or {}
            log("got", f'{asset} via {sel.get("service_name", "cache")} for {p["amount_spent"]} tUSD8')
            rc = p.get("receipt") or {}
            receipts.append(f'- {asset}: {p["reference"]} ' + ("(simulated, no tx)" if p["mode"] == "simulated" else f'lock tx {rc.get("lock_tx_hash")}'))
        else:
            reason = (p.get("error") or {}).get("message", p["status"])
            gaps.append(f"{asset}: {reason}")
            log("blocked", f"{asset}: {reason} — continuing without it")

    if not data:
        print("Unable to complete within my spending rules: " + "; ".join(gaps))
        return
    log("analyse", f"continuing my task with {len(data)} purchased dataset(s)")
    ranked = sorted(data.values(), key=lambda r: r["change_24h_pct"], reverse=True)
    lines = [f'- {r["asset"]}: {r["price"]:,} {r["currency"]}, 24h {r["change_24h_pct"]:+}%' for r in ranked]
    print("\n# Momentum brief\n")
    print(f"Strongest over 24h: {ranked[0]['asset']}." + (f" Weakest: {ranked[-1]['asset']}." if len(ranked) > 1 else ""))
    print("\n".join(lines))
    if not all(r.get("is_live_market_data") for r in ranked):
        print("\n> Demo providers returned fixture data, not live market prices.")
    if gaps:
        print("\nGaps: " + "; ".join(gaps))
    print("\n## Provenance\n" + "\n".join(receipts))
    log("done", "task complete")


if __name__ == "__main__":
    main()

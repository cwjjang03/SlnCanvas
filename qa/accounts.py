"""Offline OAuth and Responses integration through headless Chromium and the real Rust backend."""

import base64, hashlib, json, os, shutil, tempfile, threading, time, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qsl, urlencode
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from playwright.sync_api import expect
from probe import headless, root, tmp

key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
public = key.public_key().public_numbers()


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def signed(claims):
    header = dict(alg="RS256", kid="test")
    raw = ".".join(b64(json.dumps(obj).encode()) for obj in [header, claims]).encode()
    return raw.decode() + "." + b64(key.sign(raw, padding.PKCS1v15(), hashes.SHA256()))


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_GET(self):
        path, params = urlsplit(self.path).path, dict(parse_qsl(urlsplit(self.path).query))
        if path == "/.well-known/jwks.json":
            return self.respond(
                dict(
                    keys=[
                        dict(
                            kty="RSA",
                            kid="test",
                            alg="RS256",
                            use="sig",
                            n=b64(public.n.to_bytes(256, "big")),
                            e="AQAB",
                        )
                    ]
                )
            )
        if path == "/v1/models":
            if self.headers["Authorization"] == "Bearer " + fake_key:
                return self.respond(dict(data=[dict(id="gpt-test"), dict(id="gpt-image-test")]))
            assert self.headers["Authorization"].startswith("Bearer mock-access")
            return self.respond(
                dict(
                    models=[
                        dict(slug="hidden", visibility="hide"),
                        dict(slug="test-one", display_name="Sample One", visibility="list"),
                        dict(slug="test-two", display_name="Sample Two", visibility="list"),
                    ]
                )
            )
        assert path == "/api/accounts/authorize"
        assert params["code_challenge_method"] == "S256" and params["response_type"] == "code"
        assert (
            params["resource"] == "https://api.openai.com/v1"
            and "chatgpt.tokens.use.direct" in params["scope"]
        )
        assert params["redirect_uri"].startswith("http://127.0.0.1:")
        assert params["ext_agent_host_id"].startswith("urn:uuid:")
        hosts.add(params["ext_agent_host_id"])
        client = params["client_id"]
        if client == "dynamic_agent_client":
            assert params["agent_name_hint"] == "SlnCanvas"
            client = "fixture-" + scenario["person"]
        else:
            assert client == "fixture-" + scenario["person"] and "agent_name_hint" not in params
            events.append("returning")
        codes[client] = params
        values = dict(state=params["state"], client_id=client, code="temporary")
        if scenario["action"] == "deny":
            values = dict(state=params["state"], error="access_denied")

        def callback():
            try:
                with urllib.request.urlopen(
                    params["redirect_uri"] + "?" + urlencode(values), timeout=8
                ) as reply:
                    reply.read()
            except urllib.error.HTTPError as error:
                assert error.code == 400

        self.respond({})
        threading.Thread(target=callback, daemon=True).start()

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/v1/responses":
            return self.stream(json.loads(raw))
        form = dict(parse_qsl(raw.decode()))
        client = form["client_id"]
        if self.path == "/api/accounts/oauth/revoke":
            assert form["token"] == refresh[client]
            events.append("revoked")
            return self.respond({})
        assert self.path == "/api/accounts/oauth/token"
        params = codes[client]
        fresh = form["grant_type"] == "authorization_code"
        if fresh:
            if scenario["action"] == "stale":
                scenario["action"] = "ok"
                return self.respond({"error": "invalid_grant"}, 400)
            assert form["redirect_uri"] == params["redirect_uri"] and form["code"] == "temporary"
            assert b64(hashlib.sha256(form["code_verifier"].encode()).digest()) == params["code_challenge"]
        else:
            assert form["grant_type"] == "refresh_token" and form["refresh_token"] == refresh[client]
            events.append("refresh")
        refresh[client] = "mock-refresh-" + str(len(events)) + client
        data = dict(
            token_type="Bearer",
            access_token="mock-access-" + client,
            refresh_token=refresh[client],
            expires_in=25 if fresh else 3600,
        )
        if fresh:
            data.update(
                scope="openid" if scenario["action"] == "identity" else params["scope"],
                id_token=signed(
                    dict(
                        iss="https://auth.openai.com",
                        email="demo@example.org",
                        sub="other" if scenario["action"] == "mismatch" else client,
                        aud=client,
                        exp=int(time.time()) + 500,
                        nonce="bad" if scenario["action"] == "nonce" else params["nonce"],
                    )
                ),
            )
        self.respond(data)

    def stream(self, body):
        assert set(body) == {"model", "input", "instructions", "stream", "store"}
        assert body["stream"] and not body["store"] and body["input"][0]["role"] == "user"
        assert self.headers["Authorization"] == "Bearer mock-access-fixture-a"
        assert body["model"] == "test-two"
        data = json.loads(body["input"][0]["content"])["data"]
        if isinstance(data, list) and "Find the implementation" in body["instructions"]:
            assert all(row[6] == "Orbit.Api" for row in data)
        events.append("request")
        if scenario["action"] in ("limit", "expired"):
            code = 429 if scenario["action"] == "limit" else 401
            scenario["action"] = "ok"
            return self.respond({}, code)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def emit(event):
            self.wfile.write(("data: " + json.dumps(event, ensure_ascii=False) + "\r\n\r\n").encode())
            self.wfile.flush()

        try:
            emit(dict(type="response.output_text.delta", delta='{"answer":"부분 답변'))
            time.sleep(0.65)
            emit(dict(type="response.output_text.delta", delta=' 완료 L5","ids":[0,0,999999]}'))
            emit(dict(type="response.completed", response=dict(usage=dict(input_tokens=20, output_tokens=7))))
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


events, hosts, codes, refresh = [], set(), {}, {}
scenario = dict(action="deny", person="a")
fake_key = "sk-" + "offline-sample-0000"


def check(p, profile):
    q = p.locator

    def send(command, **data):
        return p.evaluate("m=>window.slnRequest(JSON.stringify(m))", dict(cmd=command, id=999, args=data))

    def state():
        return send("account", op="status")["result"]

    def connect(action):
        scenario["action"] = action
        q("#accountAdd").click()

    if q("#toMaps").is_visible():
        q("#toMaps").click()
    q("#accountOpen").click()
    connect("deny")
    expect(q("#accountState")).to_contain_text("거절")
    connect("nonce")
    expect(q("#accountState")).to_contain_text("토큰")
    assert state()["accounts"] == []
    connect("identity")
    expect(q("#accountRetry")).to_be_visible()
    assert not state()["accounts"][0]["enabled"]
    scenario["action"] = "ok"
    q("#accountRetry").click()
    expect(q("#accountModel option")).to_have_count(2)
    assert "refresh" in events and "returning" in events
    q("#welcomeDone").click()
    expect(q("#welcomeDone")).to_have_count(0)
    expect(q("#accountModel")).to_be_enabled()
    q("#accountModel").select_option("test-two")
    q("#allow-explain").uncheck()
    q("#accountsBox").screenshot(path=str(tmp / "account134.png"))
    q("#applyAccount").click()
    expect(q("#accountsBox")).not_to_be_visible()
    path = p.evaluate(
        """()=>JSON.parse(Object.keys(localStorage).find(k=>k.startsWith('ai:')).slice(3))[0]"""
    )
    account = state()["active"]
    payload = dict(
        provider="chatgpt",
        account=account,
        model="test-two",
        mode="explain",
        question="sample",
        snippet="sample",
        solution=path,
        project=0,
    )
    for change in [{}, {"project": 1}, {"model": "unknown", "mode": "find", "candidates": [[0]]}]:
        assert send("cloudStart", **(payload | change)).get("error")
    q("#explainCode").click()
    expect(q("#askOutput")).to_contain_text("허용")
    assert "request" not in events
    print("PASS denial, invalid nonce, identity-only, model filtering, refresh and project permissions")
    q("#accountOpen").click()
    q("#allow-explain").check()
    q("#applyAccount").click()
    q("#codexSearch").click()
    q("#question").fill("HealthEndpoint Get")
    q("#runAsk").click()
    expect(q("#sendTitle")).to_contain_text("test-two")
    expect(q("#payload")).not_to_contain_text("OrderStore")
    q("#noSend").click()
    expect(q("#askOutput")).to_contain_text("취소")
    assert "request" not in events
    scenario["action"] = "expired"
    q("#runAsk").click()
    q("#sendNow").click()
    expect(q("#askOutput")).to_have_text("부분 답변")
    expect(q(".askHit")).to_have_count(1)
    assert events.count("refresh") == 2
    q("#explainCode").click()
    q("#sendNow").click()
    expect(q("#askOutput")).to_contain_text("완료")
    q("#explainCode").click()
    q("#sendNow").click()
    expect(q("#askOutput")).to_have_text("부분 답변")
    q("#cancelAsk").click()
    expect(q("#askOutput")).to_contain_text("중지")
    scenario["action"] = "limit"
    q("#explainCode").click()
    q("#sendNow").click()
    expect(q("#askOutput")).to_contain_text("사용 한도")
    q("#closeAsk").click()
    q(".cm-content").get_by_text("Get", exact=True).first.dblclick()
    q("#investigate").click()
    q("[data-mode=delete]").click()
    q("#caseSend").click()
    q("#sendNow").click()
    expect(q(".caseAnswer")).to_contain_text("완료")
    expect(q(".caseAnswer .navHit")).to_have_count(1)
    p.keyboard.press("Escape")
    totals = state()["accounts"][0]
    assert (totals["requests"], totals["input"], totals["output"]) == (3, 60, 21)
    print("PASS project search, streamed explanation and impact, evidence IDs, 401, cancel, 429 and usage")
    q("#accountOpen").click()
    scenario["person"] = "b"
    connect("ok")
    expect(q("#profileSelect option")).to_have_count(2)
    expect(q("#accountModel")).to_be_enabled()
    assert state()["active"] != account and send("cloudStart", **payload).get("error")
    q("#profileSelect").select_option(account)
    expect(q("#accountModel")).to_have_value("test-two")
    q("#accountLogout").click()
    expect(q("#accountLogout")).to_have_count(0)
    assert "revoked" in events and send("cloudStart", **payload).get("error")
    scenario["person"] = "a"
    scenario["action"] = "mismatch"
    q("#profileSelect").select_option(account)
    expect(q("#accountState")).to_contain_text("일치하지")
    assert not state()["active"]
    scenario["action"] = "stale"
    q("#profileSelect").select_option(account)
    expect(q("#accountModel")).to_have_value("test-two")
    assert len(hosts) == 1 and events.count("returning") == 4
    q("#disconnectProject").click()
    expect(q("#accountsBox")).not_to_be_visible()
    assert send("cloudStart", **payload).get("error")
    q("#accountOpen").click()
    q("#accountsBox summary").click()
    q("#accountsBox input[type=password]").fill(fake_key)
    q("#keySave").click()
    expect(q("#accountModel")).to_have_value("gpt-test")
    metadata = json.dumps(state()) + p.evaluate("()=>JSON.stringify(localStorage)")
    vault = (profile / "SlnCanvas/Accounts/accounts.v1").read_bytes()
    for secret in ("mock-access", "mock-refresh", fake_key):
        assert secret not in metadata and secret.encode() not in vault
    assert b"demo@example.org" not in vault
    q("#accountLogout").click()
    expect(q("#accountLogout")).to_have_count(0)
    assert len(state()["accounts"]) == 2
    print(
        "PASS profile isolation, revocation, returning registration, unbind, API profile and Windows encryption"
    )


with (
    tempfile.TemporaryDirectory(dir=tmp, prefix="mock-auth-") as temp,
    ThreadingHTTPServer(("127.0.0.1", 0), Provider) as server,
):
    folder = Path(temp)
    profile = folder / "profile"
    shutil.copytree(root / "example", folder / "sample", ignore=shutil.ignore_patterns("bin", "obj"))
    os.environ.update(LOCALAPPDATA=str(profile), SLNCANVAS_TEST_AUTH_PORT=str(server.server_port))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with headless(folder / "sample/Orbit.sln", os.environ["SLNCANVAS_QA_BRIDGE"]) as page:
            check(page, profile)
    finally:
        server.shutdown()

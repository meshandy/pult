"""Screenshot of the phone app with fake data (run from the repo root: python3 test/ui_check.py)."""
import json, subprocess, sys, time
from playwright.sync_api import sync_playwright

STATUS = {
  "apps": [{"id": a, "name": n} for a, n in [("uplatnice","Uplatnice"),("ladica","Ladica"),("tezga","Tezga"),("spletica","Spletica"),("picassist","PicAssist"),("pult","Pult")]],
  "targets": [
    {"id":"uplatnice","name":"Uplatnice","state":{"up":1,"last_ms":182,"last_check":"2026-12-14T09:58:00Z","last_code":200}},
    {"id":"ladica","name":"Ladica","state":{"up":1,"last_ms":95,"last_check":"2026-12-14T09:58:00Z","last_code":200}},
    {"id":"tezga","name":"Tezga (stranice)","state":{"up":0,"last_ms":10000,"last_check":"2026-12-14T09:58:00Z","last_code":0,"last_error":"timeout"}},
    {"id":"tezga-ads","name":"Tezga (oglasi)","state":{"up":1,"last_ms":140,"last_check":"2026-12-14T09:58:00Z","last_code":200}},
    {"id":"spletica","name":"Spletica","state":{"up":1,"last_ms":210,"last_check":"2026-12-14T09:58:00Z","last_code":401}},
    {"id":"picassist","name":"PicAssist","state":None}],
  "unread": {"tezga": 2, "spletica": 1},
  "senders": [{"app":"tezga","set":True,"last_used":"2026-12-14T09:40:00Z"},{"app":"github","set":False}],
  "phones": 1, "email": True, "questions": {"open": 1, "token": True}, "version": {"id":"abc123","tag":""}}
Q = {"id":1,"event_id":6,"repo":"meshandy/kunaklub","number":24,"issue_title":"SP-00 posting model","asker":"claude[bot]","question":"Which database for the pilot?","options":["Postgres","SQLite"],"own":True,"status":"open","answer":None,"post_error":None}
QEVENT = {"id":6,"app":"spletica","kind":"question","title":"Pitanje: Which database for the pilot?","body":"kunaklub PR #24 · claude[bot]\n• Postgres\n• SQLite","link":"https://github.com/meshandy/kunaklub/pull/24#issuecomment-1","urgent":0,"created":"2026-12-14T09:57:00Z","read_at":None,"question":Q}
QUESTIONS = {"events": [QEVENT]}
EVENTS = {"events": [QEVENT,
  {"id":5,"app":"tezga","kind":"health","title":"Tezga (stranice) ne radi","body":"2 provjere zaredom: timeout (očekujem 200).","link":"https://tezga.com.hr/","urgent":1,"created":"2026-12-14T09:55:00Z","read_at":None},
  {"id":4,"app":"spletica","kind":"pr","title":"Novi PR #24: SP-00 posting model","body":"kunaklub · claude","link":"https://github.com/meshandy/kunaklub/pull/24","urgent":0,"created":"2026-12-14T09:20:00Z","read_at":None},
  {"id":3,"app":"tezga","kind":"booking","title":"Nova rezervacija čeka odobrenje","body":"Pekara Mlinar · 300x250 · Zagreb","link":"","urgent":0,"created":"2026-12-14T08:10:00Z","read_at":None},
  {"id":2,"app":"pult","kind":"test","title":"Probna obavijest","body":"Obavijesti rade.","link":"","urgent":0,"created":"2026-12-13T21:00:00Z","read_at":"x"}]}

srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "-d", "public"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page.on("pageerror", lambda e: errors.append(str(e)))
        def handle(route):
            u = route.request.url
            data = STATUS if "/api/status" in u else QUESTIONS if "/api/questions" in u and route.request.method == "GET" else EVENTS if "/api/events" in u else {"ok": True}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
        page.route("**/api/**", handle)
        page.goto("http://localhost:8765/")
        page.wait_for_selector(".qcard")
        page.screenshot(path="/tmp/pult-inbox.png", full_page=True)
        page.click("#open-settings")
        page.wait_for_timeout(300)
        page.screenshot(path="/tmp/pult-settings.png")
        b.close()
finally:
    srv.terminate()
print("errors:", errors or "none")

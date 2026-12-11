"""Exercise the published game with a clean Chromium profile and a matching ChromeDriver."""

import os
from urllib.request import urlopen

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait


ORIGIN = "https://wp-games.com"
options = webdriver.ChromeOptions()
options.add_argument("--headless=new")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1280,900")
options.add_argument("--force-prefers-reduced-motion")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
service = Service(os.environ.get("CHROMEDRIVER", "/usr/bin/chromedriver"))

with webdriver.Chrome(service=service, options=options) as browser:
    wait = WebDriverWait(browser, 12)

    def element(selector):
        return browser.find_element(By.CSS_SELECTOR, selector)

    def click(selector):
        element(selector).click()

    def matches(script):
        return wait.until(lambda _: browser.execute_script("return " + script))

    def start(mode):
        if not element("#new-dialog").is_displayed():
            click("[data-open-new]")
        click(f"input[name=mode][value={mode}]")
        click("#new-form button[type=submit]")
        assert "Магма" in element("#board-status").text
        assert len(browser.find_elements(By.CSS_SELECTOR, ".relic")) == 8
        assert element("#own-bonuses").get_attribute("data-owner") == "red"

    def action(origin, target):
        click(f".cell.ready[data-index='{origin}']")
        click(f".cell.valid[data-index='{target}']")
        matches(f"document.querySelector('.last-from')?.dataset.index === '{origin}' && "
                f"document.querySelector('.last-to')?.dataset.index === '{target}'")

    browser.get(ORIGIN)
    assert browser.current_url.rstrip("/") == ORIGIN
    assert browser.execute_script("return window.isSecureContext")
    matches("[...document.querySelectorAll('.mode-card img')].filter(i => i.naturalWidth).length === 2")
    assert len({i.get_attribute("src") for i in browser.find_elements(By.CSS_SELECTOR, ".mode-card img")}) == 2
    start("local")
    click("[data-open-rules]")
    matches("[...document.querySelectorAll('#rules-dialog img')].filter(i => i.naturalWidth).length === 4")
    click("#rules-dialog .button-primary")
    click("#menu-button")
    matches("[...document.querySelectorAll('#builder-parts canvas')].length === 9")
    click(".module-card:has(input[name=head][value='2'])")
    click(".field-card:has(input[value=red-sand])")
    for setting in ["music", "sounds"]:
        selector = f"input[name={setting}]"
        if element(selector).is_selected():
            click(selector)
        click(selector)
    click("#settings-dialog .button-primary")
    browser.refresh()
    start("local")
    assert element("html").get_attribute("data-field") == "red-sand"
    print("Desktop, artwork, rules, constructor, saved texture: OK", flush=True)

    # Meet on opposite sides of a pyramid. Its hidden bonus is sampled by the game.
    saw_bonus = saw_attack = False
    for attempt in range(12):
        if attempt:
            start("local")
        action(42, 43)
        assert "Кобальт" in element("#board-status").text
        action(21, 20)
        action(43, 35)
        action(20, 28)
        action(35, 36)
        assert element(".base-marker.red .base-stock b").text == "1"
        assert len(browser.find_elements(By.CSS_SELECTOR, ".relic-cell")) == 7
        if element("#own-bonuses").get_attribute("data-owner") == "red":
            button = element("#own-bonuses .bonus-item:enabled")
            kind = button.get_attribute("data-bonus")
            assert button.text == "1"
            button.click()
            if kind == "move":
                action(40, 32)
            else:
                action(36, 28)
                saw_attack = True
            assert element(f".bonus-strip[data-owner=red] [data-bonus={kind}] b").text == "0"
            saw_bonus = True
        if not saw_attack:
            action(28, 36)
            saw_attack = bool(element("#shot-result").text)
        if saw_bonus and saw_attack:
            break
    assert saw_bonus and saw_attack
    matches("""['step','shot-1','shot-2','shot-3','music'].every(name =>
      performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/'+name+'.mp3')))""")
    for url in ["music", "step", "shot-1", "shot-2", "shot-3"]:
        with urlopen(f"{ORIGIN}/assets/audio/{url}.mp3", timeout=10) as response:
            assert response.headers.get_content_type() == "audio/mpeg"
    print("Duel, trophies, bonus earned and spent, attack and sound files: OK", flush=True)

    browser.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True,
    })
    start("bot")
    matches("document.querySelectorAll('#board .cell').length === 64")
    matches("getComputedStyle(document.querySelector('.token.blue')).getPropertyValue('--sprite-saturation').trim() === '0'")
    assert browser.execute_script("""
        const rect = document.querySelector('#board').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('#own-bonuses .bonus-item')];
        return rect.left >= 0 && rect.right <= innerWidth && buttons.every(b => {
            const r = b.getBoundingClientRect();
            return r.width >= 24 && r.height >= 24 && r.left >= 0 && r.right <= innerWidth;
        });""")
    initial = [e.get_attribute("style") for e in browser.find_elements(By.CSS_SELECTOR, ".token.blue")]
    action(42, 43)
    wait.until(lambda _: any(t["type"] == "worker" and t["url"].endswith("/bot-worker.js")
                             for t in browser.execute_cdp_cmd("Target.getTargets", {})["targetInfos"]))
    wait.until(lambda _: [e.get_attribute("style") for e in browser.find_elements(By.CSS_SELECTOR, ".token.blue")] != initial)
    matches("document.querySelector('.board-panel').dataset.team === 'red'")
    errors = [log for log in browser.get_log("browser") if log["level"] == "SEVERE"
              and "/favicon.ico" not in log["message"]]
    assert not errors, errors
    print("Mobile board and controls, grey opponent, live module worker, bot reply, console: OK")

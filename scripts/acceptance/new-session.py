#!/usr/bin/env python
"""Create a DSH session in one workspace and send one prompt to it.

Part of the real-machine acceptance procedure (docs/real-machine-acceptance.md).
It only drives the browser: it does not wait for the answer, because waiting and
collecting evidence is `watch-turn.py`'s job — keeping them apart is what lets a
run survive a slow TIA open (or a question the model asks mid-run).

    python scripts/acceptance/new-session.py \
        --url "http://127.0.0.1:3095/?token=…" \
        --workspace HF48e \
        --prompt temp/acceptance/round1.txt \
        --shot temp/acceptance/sent.png

Exit codes: 0 sent, 2 usage, 3 no browser channel, 4 composer did not take the
whole prompt (nothing was sent in that case).
"""

from __future__ import annotations

import argparse
import sys

from playwright.sync_api import sync_playwright


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True, help="the token URL dsh printed")
    parser.add_argument("--workspace", required=True, help="workspace row to create the session in, e.g. HF48e")
    parser.add_argument("--prompt", required=True, help="UTF-8 file holding the prompt")
    parser.add_argument("--shot", default="", help="optional screenshot path for the post-send state")
    parser.add_argument("--timeout", type=int, default=30000, help="per-locator timeout in ms")
    return parser.parse_args()


def launch(playwright):
    """A headless browser from an installed channel: the bundled download may be absent."""
    for channel in ("msedge", "chrome"):
        try:
            browser = playwright.chromium.launch(headless=True, channel=channel)
            print("browser channel:", channel)
            return browser
        except Exception:
            continue
    raise SystemExit("no installed browser channel (tried msedge, chrome); run `playwright install chromium`")


def open_session(page, workspace: str, timeout: int) -> None:
    """Click 'New session in <workspace>': its button only exists on hover."""
    row = page.get_by_text(workspace, exact=True).first
    row.hover()
    page.wait_for_timeout(600)
    target = page.locator(f'button[aria-label="New session in {workspace}"]')
    if target.count() > 0 and target.first.is_visible():
        target.first.click()
        print(f"clicked 'New session in {workspace}'")
    else:
        row.click()
        page.wait_for_timeout(400)
        page.keyboard.press("Control+Alt+N")
        print("used Ctrl+Alt+N on the workspace row")
    page.wait_for_timeout(1500)


def fill_and_send(page, prompt: str, timeout: int) -> None:
    composer = page.locator("textarea, [contenteditable='true']").first
    composer.wait_for(state="visible", timeout=timeout)
    composer.click()
    # type() would submit at the first newline; fill() never presses keys.
    try:
        composer.fill(prompt)
        print("filled via fill()")
    except Exception:
        page.keyboard.insert_text(prompt)
        print("filled via insert_text()")
    page.wait_for_timeout(500)

    tail = prompt[-30:]
    try:
        current = composer.input_value(timeout=2000)
    except Exception:
        current = composer.inner_text()
    if tail not in current:
        raise SystemExit(f"the composer does not hold the whole prompt (ends with {current[-40:]!r}); nothing sent")

    send = page.locator('button[aria-label*="end" i], button[title*="Send" i]')
    if send.count() > 0:
        send.first.click()
        print("clicked the send button")
    else:
        composer.press("Enter")
        print("pressed Enter")


def main() -> int:
    args = parse_args()
    with open(args.prompt, encoding="utf-8") as handle:
        prompt = handle.read().strip()
    if not prompt:
        print("the prompt file is empty", file=sys.stderr)
        return 2

    with sync_playwright() as playwright:
        browser = launch(playwright)
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        page.goto(args.url, wait_until="load")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(1200)

        open_session(page, args.workspace, args.timeout)
        fill_and_send(page, prompt, args.timeout)

        page.wait_for_timeout(4000)
        if args.shot:
            page.screenshot(path=args.shot)
            print("screenshot:", args.shot)
        print("url after send:", page.url)
        body = page.locator("body").inner_text(timeout=5000)
        print("---- screen tail (the session should be running) ----")
        print(body[-600:])
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

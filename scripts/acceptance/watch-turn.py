#!/usr/bin/env python
"""Wait for the newest DSH session of one workspace to finish, then print the evidence.

Part of the real-machine acceptance procedure (docs/real-machine-acceptance.md).
The evidence is the tool results as the controller returned them, not the model's
summary: a summary can be optimistic or truncated, and a session blocked on
`ask_user_question` has none at all.

    python scripts/acceptance/watch-turn.py \
        --workspace-cwd "C:\\Users\\Ansel\\Documents\\dsh-automation-suite\\0.2.6-pre\\HF48e" \
        --timeout 1800

`--workspace-cwd` is the session's working directory (a workspace row in the UI);
the session folder is derived from it exactly the way DSH encodes it.

Do not pipe this script into `Select-Object`: the pipe buffers until exit and
every progress line is lost while the run is still going.
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time

import zstandard


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--home", default=os.path.join(os.environ["USERPROFILE"], "Documents", "dsh-automation-suite-test"),
                        help="DSH_HOME of the test env (default: %(default)s)")
    parser.add_argument("--workspace-cwd", required=True, help="the session's cwd, i.e. the workspace directory")
    parser.add_argument("--session", default="", help="session id (or a unique fragment) to inspect instead of the newest one")
    parser.add_argument("--timeout", type=int, default=1800, help="seconds to wait for turn/end (default 1800)")
    parser.add_argument("--since", type=int, default=900, help="only consider sessions touched in the last N seconds")
    parser.add_argument("--poll", type=int, default=10, help="seconds between log reads")
    return parser.parse_args()


def session_dir_name(workspace_cwd: str) -> str:
    """DSH's encoding: drop the drive colon, then turn every '\\' and ':' into '-'."""
    trimmed = workspace_cwd.strip().rstrip("\\")
    if len(trimmed) > 1 and trimmed[1] == ":":
        trimmed = trimmed[0] + trimmed[2:]
    return "--" + trimmed.replace("\\", "-").replace(":", "-") + "--"


def newest_session(root: str, not_before: float) -> str | None:
    best: tuple[str, float] | None = None
    for path in glob.glob(os.path.join(root, "session-*")):
        log = os.path.join(path, "session.v4.jsonl.zstd")
        if not os.path.exists(log):
            continue
        mtime = os.path.getmtime(log)
        if mtime < not_before:
            continue
        if best is None or mtime > best[1]:
            best = (path, mtime)
    return None if best is None else best[0]


def read_events(log_path: str) -> list[dict]:
    """Every frame, not just the first: Node's zstd helpers stop at frame one."""
    decompressor = zstandard.ZstdDecompressor()
    with open(log_path, "rb") as handle:
        data = decompressor.stream_reader(handle, read_across_frames=True).read()
    events = []
    for line in data.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                events.append(json.loads(line))
            except Exception:
                continue
    return events


def text_of(event: dict) -> str:
    message = event.get("data", {}).get("message") or {}
    return " ".join(part.get("text", "") for part in message.get("content", []) if part.get("type") == "text")


def main() -> int:
    args = parse_args()
    root = os.path.join(args.home, "sessions", session_dir_name(args.workspace_cwd))
    if not os.path.isdir(root):
        print("no such session root:", root, file=sys.stderr)
        return 2

    started = time.time() - args.since
    deadline = time.time() + args.timeout
    session: str | None = None
    events: list[dict] = []

    if args.session:
        # Reviewing an earlier run: name it, do not guess by recency.
        matches = [path for path in glob.glob(os.path.join(root, f"*{args.session}*")) if os.path.isdir(path)]
        if len(matches) != 1:
            print(f"--session {args.session!r} matched {len(matches)} session(s) under {root}", file=sys.stderr)
            return 2
        session = matches[0]

    while time.time() < deadline:
        if session is None:
            session = newest_session(root, started)
        if session is not None:
            try:
                events = read_events(os.path.join(session, "session.v4.jsonl.zstd"))
            except Exception as error:
                # The log is appended while the turn runs; a partial frame is expected.
                print("log not readable yet:", str(error)[:80], flush=True)
                events = []
            ends = [event for event in events if event.get("type") == "turn/end"]
            starts = [event for event in events if event.get("type") == "turn/start"]
            if starts and len(ends) >= len(starts):
                # The log's own clock, not "--since": a window that reaches back can pick up a
                # session that finished long ago, and "finished after 26010 s" would be a lie.
                stamps = [event.get("time", 0) for event in events if isinstance(event.get("time"), int)]
                elapsed = (max(stamps) - min(stamps)) / 1000 if len(stamps) >= 2 else 0
                print("turn finished (session ran %.0f s)" % elapsed, flush=True)
                break
            steps = sum(1 for event in events if event.get("type") == "step/end")
            print("waiting: %d event(s), %d step(s) done" % (len(events), steps), flush=True)
        else:
            print("waiting for the session directory", flush=True)
        time.sleep(args.poll)

    if not events:
        print("no session log found under", root, file=sys.stderr)
        return 3

    print("session:", os.path.basename(session))
    ends = [event for event in events if event.get("type") == "turn/end"]
    if ends:
        print("turn/end reason:", json.dumps(ends[-1]["data"].get("reason"), ensure_ascii=False))
    else:
        # A turn blocked on ask_user_question never ends; show what it is waiting on.
        print("NO turn/end — the turn is still running or waiting for an answer. Last events:")
        for event in events[-8:]:
            print(" ", event.get("type"), text_of(event)[:160].replace("\n", " "))

    calls: dict[str, str] = {}
    for event in events:
        if event.get("type") == "tool/call":
            calls[event["data"]["callId"]] = event["data"].get("name", "?")

    print("\n---- tool calls (excluding plumbing) ----")
    plumbing = {"pwsh", "write", "read", "glob", "grep", "todo_write", "ask_user_question", "skill"}
    for name in calls.values():
        if name not in plumbing:
            print(" ", name)

    print("\n---- tool results, as the tool wrote them (the evidence lives here) ----")
    ui_noise = {"todo_write", "ask_user_question", "skill"}
    for event in events:
        if event.get("type") != "tool/result":
            continue
        name = calls.get(event["data"]["message"].get("toolCallId"), "?")
        if name in ui_noise:
            continue
        body = text_of(event)
        if not body:
            continue
        print(f"\n===== {name}")
        print(body[:2200])

    print("\n---- final assistant text (a summary, NOT the evidence) ----")
    answers = [event for event in events if event.get("type") == "assistant/message" and text_of(event).strip()]
    print(text_of(answers[-1])[:6000] if answers else "(none: the turn never produced a closing message)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

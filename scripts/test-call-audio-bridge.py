"""Experimental PCM transport for an already active OpenWA test call.

This is a transport probe, not a conversational agent. It sends an optional
16-bit mono 16 kHz WAV and saves received call audio to another WAV. It never
starts a call. An ASR/response/TTS loop can replace ``next_outbound`` later.

Example:
  OPENWA_API_KEY_FILE=/path/to/key python scripts/test-call-audio-bridge.py \
    --base-url https://openwa.example/api --session-id UUID \
    --seconds 10 --output received.wav --live
"""

import argparse
import base64
import json
import os
import sys
import time
import urllib.request
import wave
from pathlib import Path


RATE = 16_000
FRAME_MS = 180
FRAME_BYTES = RATE * 2 * FRAME_MS // 1000


def read_pcm(path: Path) -> bytes:
    with wave.open(str(path), "rb") as source:
        if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, RATE):
            raise ValueError("Input WAV must be 16-bit mono PCM at 16 kHz")
        return source.readframes(source.getnframes())


def request(url: str, key: str, method: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    message = urllib.request.Request(
        url, data=data, method=method,
        headers={"X-API-Key": key, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(message, timeout=5) as response:
        return json.load(response)


def bridge(base_url: str, session_id: str, key: str, seconds: float, output: Path,
           outbound: bytes = b"", *, live: bool = False) -> dict:
    if not live:
        raise ValueError("Live call access requires --live")
    if not 0 < seconds <= 180:
        raise ValueError("Duration must be between 0 and 180 seconds")
    url = f"{base_url.rstrip('/')}/sessions/{session_id}/test-call"
    state = request(url, key, "GET").get("call")
    if not state or state.get("status") != "active":
        raise RuntimeError("No active test call for this session")

    cursor = 0
    sent = 0
    received = 0
    late_frames = 0
    start = time.monotonic()
    frame_count = round(seconds * 1000 / FRAME_MS)
    with wave.open(str(output), "wb") as sink:
        sink.setnchannels(1)
        sink.setsampwidth(2)
        sink.setframerate(RATE)
        for frame in range(frame_count):
            due = start + frame * FRAME_MS / 1000
            time.sleep(max(0, due - time.monotonic()))
            if time.monotonic() - due > FRAME_MS / 1000:
                late_frames += 1
            chunk = outbound[sent:sent + FRAME_BYTES]
            sent += len(chunk)
            if chunk and len(chunk) < FRAME_BYTES:
                chunk = chunk.ljust(FRAME_BYTES, b"\0")
            answer = request(url + "/audio", key, "POST", {
                "mic": base64.b64encode(chunk).decode("ascii"), "cursor": cursor,
            })
            cursor = answer["cursor"]
            incoming = base64.b64decode(answer["audio"], validate=True)
            if len(incoming) % 2:
                raise ValueError("The received PCM has an incomplete sample")
            sink.writeframes(incoming)
            received += len(incoming)
    return {"sentSeconds": round(sent / (RATE * 2), 2),
            "receivedSeconds": round(received / (RATE * 2), 2),
            "lateFrames": late_frames}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--session-id", required=True)
    parser.add_argument("--api-key-file", default=os.getenv("OPENWA_API_KEY_FILE"))
    parser.add_argument("--seconds", type=float, default=10)
    parser.add_argument("--input-wav", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    if not args.api_key_file:
        parser.error("--api-key-file or OPENWA_API_KEY_FILE is required")
    key = Path(args.api_key_file).read_text(encoding="utf-8").strip()
    outbound = read_pcm(args.input_wav) if args.input_wav else b""
    result = bridge(args.base_url, args.session_id, key, args.seconds,
                    args.output, outbound, live=args.live)
    print(json.dumps(result), file=sys.stdout)


if __name__ == "__main__":
    main()

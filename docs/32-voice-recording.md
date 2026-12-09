# 32 - Dashboard Voice Recording

## 32.1 Overview

The dashboard's chat composer (`dashboard/src/components/chats/ChatComposer.tsx`) can record a voice
note straight from the browser's microphone and send it as a real WhatsApp voice note — the bubble
with a waveform and a play button, not a plain audio-file attachment. Before this, the only way to
send audio from the dashboard was attaching an existing file, which always went out as a regular
audio message (`ptt: false`).

Nothing about attaching an existing audio file changed: that path still sends `ptt` omitted/false, as
before. The microphone button is an additional, independent way to produce an attachment.

## 32.2 UX flow

The Send button in the composer becomes a microphone (`Mic`) whenever the text field is empty and no
file is staged — matching WhatsApp Web and Telegram Web, where the mic only appears with nothing else
to send.

1. **Idle → Recording.** Clicking the mic calls `getUserMedia({ audio: true })`. Once granted, a red
   pulsing dot, an `m:ss` timer, a cancel button (trash icon) and a stop button replace the text field.
2. **Recording → Preview.** Stopping moves to a preview bar: play/pause the take locally (a plain
   `<audio>` element over an object URL of the raw recorded blob — nothing has been uploaded yet),
   see its duration, discard it, or send it.
3. **Send.** Only on Send does anything reach the server: the raw blob (whatever container the
   browser's `MediaRecorder` produced — `audio/webm;codecs=opus` on Chromium, `audio/mp4` on Safari)
   is base64-encoded and posted to `POST /sessions/:sessionId/media/convert/voice`; the Ogg/Opus bytes
   that come back are sent through `POST /sessions/:sessionId/messages/send-audio` with `ptt: true`.
   Reply context (quoting another message) is preserved the same way a text or attached-file send
   preserves it.

A permission denial, an unsupported browser (no `MediaRecorder`/`getUserMedia`), or an empty recording
surface a toast and drop back to idle. A failed conversion or send leaves the recording in the preview
bar so the operator can retry without recording again.

The hook backing all of this, `dashboard/src/hooks/useAudioRecorder.ts`, owns the microphone stream
end to end — every exit path (stop, cancel, discarding a stale take, the composer unmounting mid-take,
or the browser unmount while a permission prompt is still open) releases every track, so the browser's
mic-in-use indicator never outlives the composer that asked for it. A single take is capped at 5
minutes.

## 32.3 Server requirements

Recording works in the browser regardless of configuration, but **sending** depends on the gateway's
server-side media conversion being enabled — it is **off by default**:

```bash
MEDIA_CONVERSION_ENABLED=true
```

Without it, `POST /media/convert/voice` answers `503` with:

> Media conversion is disabled. Set MEDIA_CONVERSION_ENABLED=true to enable it.

Conversion also needs a runnable `ffmpeg` binary on the host. The official Docker image ships one; a
source install or a custom image needs it on `PATH`, or pointed at with:

```bash
FFMPEG_PATH=/path/to/ffmpeg   # only if ffmpeg isn't already on PATH
```

If `ffmpeg` can't be run, the same endpoint answers `503`:

> Media conversion is enabled but the ffmpeg binary could not be run. Install ffmpeg, or set FFMPEG_PATH.

Optional tuning (defaults shown):

```bash
MEDIA_CONVERSION_TIMEOUT_MS=60000           # kill one conversion past this long
MEDIA_CONVERSION_MAX_OUTPUT_BYTES=52428800  # cap the CONVERTED bytes (50 MiB)
MEDIA_CONVERSION_CONCURRENCY=2              # max concurrent ffmpeg processes
```

Restarting the gateway container after changing these is enough — no rebuild needed on the official
image.

## 32.4 API key requirements

`POST /media/convert/voice` is gated like any other route:

- **Role:** the key must be `operator` or `admin` (`@RequireRole(ApiKeyRole.OPERATOR)` — `viewer` keys
  are refused, same as every other route that writes).
- **Capability:** the key must carry `media:convert` (`ApiKeyCapability.MEDIA_CONVERT`). A key that is
  otherwise `operator`/`admin` but has this capability explicitly denied gets refused too.

The composer does not hide the microphone button when a key lacks this capability (unlike, for
example, how it hides the `/`-template picker for a key without `templates:read`) — a key that can't
convert still sees the mic, records normally, and only learns it can't send at the final step, via an
error toast. Check **Chaves API** in the dashboard if voice sends fail for a key that otherwise writes
fine.

## 32.5 Troubleshooting

| Symptom                                                        | Cause                                                               | Fix                                                                     |
| ---------------------------------------------------------------| -------------------------------------------------------------------| -------------------------------------------------------------------------|
| No microphone button at all                                    | Running a build without this feature, or field/attachment not empty| Clear the field and remove any staged attachment; update the dashboard |
| Browser never prompts for mic permission                       | Page is not served over HTTPS or `localhost`                       | `getUserMedia` requires a secure context — serve the dashboard over TLS |
| "Media conversion is disabled..." toast                        | `MEDIA_CONVERSION_ENABLED` is unset/false                          | Set it to `true` and restart the gateway container (§32.3)             |
| "...ffmpeg binary could not be run" toast                      | No usable `ffmpeg` on the host                                     | Use the official image, or install ffmpeg / set `FFMPEG_PATH`          |
| Send fails right after conversion succeeds                     | API key lacks `operator`/`admin` role or `media:convert` capability| Grant the role/capability on **Chaves API** (§32.4)                    |
| Recipient sees a file that won't play instead of a voice bubble| An audio file was attached via "+" (not recorded) — it never carries `ptt: true` | Expected: use the mic to send as a real voice note |

# EV — Voice Assistant

A real front end + back end app. The front end handles the mic, the voice
output, and the HUD; the back end is a small Node/Express server that sends
every single thing you say to Claude (with tool-calling) so EV can actually
understand open-ended requests — not just a fixed list of phrases — and always
has something to say back.

## What EV can do

Anything expressible in natural language, including:
- Opening websites, running web searches
- Taking and reading back notes, clearing them
- Setting timers
- Answering questions (time, date, math, general knowledge)
- Remembering your name
- Ordinary conversation

Because a real LLM is interpreting every command instead of pattern matching,
EV replies to *everything* you say — it no longer silently ignores commands it
doesn't recognize.

## Setup

1. **Install dependencies**
   ```
   npm install
   ```

2. **Add your API key**
   ```
   cp .env.example .env
   ```
   Open `.env` and set:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```
   Get a key at https://console.anthropic.com/ — this is required; without it
   EV will start but won't be able to think (you'll see a warning in the app).

3. **(Optional) Natural premium voice**
   EV automatically picks the best-sounding voice already built into your
   browser (Chrome/Edge ship decent neural voices). If you want a noticeably
   more natural voice, add an [ElevenLabs](https://elevenlabs.io/) key to
   `.env`:
   ```
   ELEVENLABS_API_KEY=...
   ELEVENLABS_VOICE_ID=21m00Tcm4TlvDq8ikWAM
   ```
   Then turn on "Use premium AI voice" in the app's settings (gear icon).
   Without this key, EV works fully using the browser voice — this is optional.

4. **Run it**
   ```
   npm start
   ```
   Then open **http://localhost:3787** in Chrome or Edge (best speech-recognition
   support). Allow microphone access when prompted.

## How it fixes the old version

- **Every command gets a reply.** The old build used hand-written regex
  patterns and silently failed on anything it didn't match. Now every
  message goes to Claude, which is instructed to always produce a spoken
  reply — the server also guarantees a fallback string if that somehow comes
  back empty, so EV never goes quiet.
- **It does things, not just answers questions.** Claude has real tools
  (`open_website`, `web_search`, `take_note`, `clear_notes`, `set_timer`,
  `set_user_name`) it can call for any phrasing of a request, instead of
  needing an exact keyword match.
- **Front end / back end split.** The browser only handles mic capture,
  voice playback, and executing actions locally (things a server can't do,
  like opening a tab). All language understanding happens server-side, where
  your API key stays private instead of being exposed in browser code.

## Notes & limits

- Speech recognition quality depends on the browser — Chrome and Edge are
  most reliable; Safari and Firefox support varies.
- The premium voice step is optional and costs API usage on ElevenLabs' side;
  everything else works with just the Anthropic key.
- Notes and your name are stored in the browser's local storage, per device.

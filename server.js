require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
const ELEVENLABS_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';

// ---------------------------------------------------------------------------
// Tools EV can invoke. These describe *intent* — the actual work (opening a
// tab, starting a timer, writing a note to storage) happens in the browser,
// because that's where those things are possible. The backend's job is just
// to turn natural language into a reliable structured decision every time.
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'open_website',
    description: 'Open a specific website for the user in a new browser tab.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// URL to open.' },
        label: { type: 'string', description: 'Short human name of the site, e.g. "YouTube".' }
      },
      required: ['url', 'label']
    }
  },
  {
    name: 'web_search',
    description: 'Run a web search for the user and open the results in a new tab.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query']
    }
  },
  {
    name: 'take_note',
    description: "Save a short note or reminder to the user's note list.",
    input_schema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text']
    }
  },
  {
    name: 'clear_notes',
    description: "Delete everything in the user's note list.",
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'set_timer',
    description: 'Start a countdown timer for the user.',
    input_schema: {
      type: 'object',
      properties: {
        seconds: { type: 'number', description: 'Total duration in seconds.' },
        label: { type: 'string', description: 'What the timer is for, if stated.' }
      },
      required: ['seconds']
    }
  },
  {
    name: 'set_user_name',
    description: 'Remember what the user wants to be called from now on.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name']
    }
  }
];

const SYSTEM_PROMPT = `You are EV, a capable personal voice assistant with a real personality: warm, quick, a little wry, never robotic or over-formal.

Rules you always follow:
1. ALWAYS produce a short spoken-style reply as plain text — one to three sentences, no markdown, no bullet points, nothing that sounds awkward read aloud. This is non-negotiable: even if you also call a tool, or if the request is unclear, or small talk, or nonsense, you still say something natural back. Never return an empty reply.
2. When the user is asking you to actually DO something you have a tool for (open a site, search the web, save a note, clear notes, start a timer, remember their name), call the matching tool AND say what you're doing in your reply, e.g. "On it — opening YouTube now."
3. When the user asks a question you can just answer (time, date, math, general knowledge, "what are my notes", who/what/when general knowledge questions), just answer directly in your reply text. Don't invent a tool for things you can simply say.
4. You are given the user's current local time, their name if known, and their saved notes as context — use them directly, don't ask the user to repeat information you already have.
5. If a request is ambiguous, make the most reasonable interpretation and act, rather than asking a clarifying question — this is a fast voice interface, not a form.
6. Keep replies concise. This is spoken aloud, not read.`;

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    llmConfigured: Boolean(ANTHROPIC_API_KEY),
    ttsAvailable: Boolean(ELEVENLABS_API_KEY)
  });
});

app.post('/api/command', async (req, res) => {
  const { message, history, userName, notes, clientTime } = req.body || {};

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ reply: "I didn't catch anything — try again?", actions: [] });
  }

  if (!ANTHROPIC_API_KEY) {
    return res.status(200).json({
      reply: "I don't have an AI key configured yet, so my brain's offline. Add ANTHROPIC_API_KEY to the server's .env file and restart me.",
      actions: [],
      setupNeeded: true
    });
  }

  const contextLines = [
    `Current local time for the user: ${clientTime || new Date().toString()}.`,
    userName ? `The user has asked to be called: ${userName}.` : `The user's name is not yet known.`,
    Array.isArray(notes) && notes.length
      ? `The user's saved notes are: ${notes.map((n, i) => `${i + 1}) ${n}`).join(' ')}`
      : `The user has no saved notes right now.`
  ].join(' ');

  const messages = [
    ...(Array.isArray(history) ? history.slice(-10) : []),
    { role: 'user', content: `${contextLines}\n\nUser said: "${message}"` }
  ];

  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 500,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages
      })
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      console.error('Anthropic API error', upstream.status, errText);
      return res.status(200).json({
        reply: "I'm having trouble thinking right now — the AI service didn't respond properly. Mind trying again in a moment?",
        actions: []
      });
    }

    const data = await upstream.json();
    const content = Array.isArray(data.content) ? data.content : [];

    const replyText = content
      .filter((block) => block.type === 'text' && block.text)
      .map((block) => block.text.trim())
      .join(' ')
      .trim();

    const actions = content
      .filter((block) => block.type === 'tool_use')
      .map((block) => ({ name: block.name, input: block.input }));

    // Guarantee a reply every single time, even if the model only called a
    // tool with no accompanying text (this is the fix for commands that
    // used to go unanswered).
    const fallbackReply = actions.length
      ? "Done."
      : "I'm not sure how to help with that yet, but I'm listening — try rephrasing it.";

    res.json({
      reply: replyText || fallbackReply,
      actions
    });
  } catch (err) {
    console.error('Command handling failed', err);
    res.status(200).json({
      reply: "Something went wrong on my end reaching the AI service. Check the server's internet connection and try again.",
      actions: []
    });
  }
});

// Optional premium natural-voice TTS proxy (ElevenLabs). Frontend calls this
// only if /api/health reports ttsAvailable: true; otherwise it uses the
// browser's built-in speech synthesis automatically.
app.post('/api/tts', async (req, res) => {
  if (!ELEVENLABS_API_KEY) {
    return res.status(501).json({ error: 'TTS not configured' });
  }
  const { text } = req.body || {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'Missing text' });
  }

  try {
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
          'xi-api-key': ELEVENLABS_API_KEY
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_turbo_v2_5',
          voice_settings: { stability: 0.45, similarity_boost: 0.8 }
        })
      }
    );

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      console.error('ElevenLabs error', upstream.status, errText);
      return res.status(502).json({ error: 'TTS upstream error' });
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.send(buffer);
  } catch (err) {
    console.error('TTS proxy failed', err);
    res.status(500).json({ error: 'TTS proxy failed' });
  }
});

const PORT = process.env.PORT || 3787;
app.listen(PORT, () => {
  console.log(`EV is running at http://localhost:${PORT}`);
  if (!ANTHROPIC_API_KEY) {
    console.warn('⚠️  ANTHROPIC_API_KEY is not set — EV will start but cannot think until you add one to .env');
  }
});

import { handleChat } from '../lib/ai.js';

// Give longer model generations time to stream on Vercel plans that allow it.
export const config = { maxDuration: 60 };

export default async function chat(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  return handleChat(req, res);
}

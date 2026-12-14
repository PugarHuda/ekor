import { app } from './app.ts'

// Vercel function entry: every path is rewritten here (vercel.json).
export const GET = app.fetch
export const POST = app.fetch
export const OPTIONS = app.fetch

import { handleSchedule } from '@vercel/schedules'
import { tick } from './app.ts'

// Vercel Schedules entry (vercel.json): private, only Vercel's scheduler can call it.
export const POST = handleSchedule(async () => {
  console.log('tick', JSON.stringify(await tick()))
})

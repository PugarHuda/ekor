import { handleSchedule } from '@vercel/schedules'
import { tick } from './app.ts'

// Vercel Schedules entry (vercel.json): private, only Vercel's scheduler can call it.
export const POST = handleSchedule(async () => {
  const steps = await tick()
  console.log('tick', JSON.stringify(steps))
  if (steps.snapshot !== 'ok') throw new Error(`snapshot: ${steps.snapshot}`) // shows as failed in the schedule's history
})

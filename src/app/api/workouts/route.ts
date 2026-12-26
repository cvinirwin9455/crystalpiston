import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { hasCoachAccess } from '@/lib/roles'
import { normalizeWorkoutDistance } from '@/lib/workout-distance'

// POST /api/workouts - Create a workout
export async function POST(request: Request) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Use service role to bypass RLS for admin operations
  const { createClient: createSupabaseClient } = await import('@supabase/supabase-js')
  const adminClient = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  // Check role using service role client (bypasses RLS on users table)
  const { data: profile } = await adminClient
    .from('users')
    .select('role, has_coach_access')
    .eq('id', user.id)
    .single()

  if (!hasCoachAccess(profile)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json()
  const { weekId, day, type, trainingType, title, miles, description, paceTarget, location, coachNotes, sortOrder, distanceUnit, structure } = body

  if (!weekId || !day) {
    return NextResponse.json({ error: 'weekId and day are required' }, { status: 400 })
  }

  // Same distance rules as saving a week: a rest day never keeps a distance or structure,
  // swim distances are stored in metres, and a bad distance is rejected.
  const workoutType = type || 'run'
  const normalized = normalizeWorkoutDistance({ type: workoutType, miles, distanceUnit, structure })
  if (normalized.error) {
    return NextResponse.json({ error: `This workout ${normalized.error}. Correct the distance and try again.` }, { status: 400 })
  }
  const { data: workout, error } = await adminClient
    .from('workouts')
    .insert({
      week_id: weekId,
      day,
      type: workoutType,
      training_type: trainingType || null,
      title: title || null,
      miles: normalized.miles,
      distance_unit: normalized.distanceUnit,
      structure: normalized.structure,
      description: description || null,
      pace_target: paceTarget || null,
      location: location || null,
      coach_notes: coachNotes || null,
      sort_order: sortOrder || 0,
    })
    .select()
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, workoutId: workout.id })
}

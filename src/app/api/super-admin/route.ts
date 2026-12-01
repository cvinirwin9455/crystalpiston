import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { sendCoachInviteEmail, getBrandFromDomain } from '@/lib/invite-emails'
import { seedExerciseLibrary } from '@/lib/seed-exercise-library'

async function getAdminClient() {
  const { createClient: createSupabaseClient } = await import('@supabase/supabase-js')
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

// GET /api/super-admin - Get overview data for super admin
export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const adminClient = await getAdminClient()

  // Verify super admin
  const { data: profile } = await adminClient
    .from('users')
    .select('is_super_admin')
    .eq('id', user.id)
    .single()

  if (!profile?.is_super_admin) {
    return NextResponse.json({ error: 'Super admin access required' }, { status: 403 })
  }

  // Handle specific actions via query params
  const { searchParams } = new URL(request.url)
  const action = searchParams.get('action')

  if (action === 'org-owner') {
    const orgId = searchParams.get('orgId')
    if (!orgId) return NextResponse.json({ error: 'orgId required' }, { status: 400 })

    const coachId = searchParams.get('coachId')

    // Prefer the specifically selected coach. Older links only carry an org,
    // so they continue to fall back to that organization's account coach.
    let ownerQuery = adminClient
      .from('users')
      .select('id, name, email, avatar_url, coach_level')
      .eq('organization_id', orgId)

    if (coachId) {
      ownerQuery = ownerQuery.eq('id', coachId)
    } else {
      ownerQuery = ownerQuery.eq('role', 'admin').eq('coach_level', 'account_coach')
    }

    const { data: owner } = await ownerQuery.maybeSingle()

    if (!owner && coachId) {
      return NextResponse.json({ error: 'Target coach not found in organization' }, { status: 404 })
    }

    // Does this coach ALSO have a linked client account (dual-role)? Used to
    // decide whether "Switch to My Training" should appear while viewing them.
    const hasClientAccount = async (userId: string | null | undefined): Promise<boolean> => {
      if (!userId) return false
      const { data } = await adminClient
        .from('clients')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle()
      return !!data
    }

    if (!owner) {
      // Fallback: get any admin in that org
      const { data: anyAdmin } = await adminClient
        .from('users')
        .select('id, name, email, avatar_url, coach_level')
        .eq('organization_id', orgId)
        .eq('role', 'admin')
        .limit(1)
        .single()

      return NextResponse.json({
        id: anyAdmin?.id || null,
        name: anyAdmin?.name || 'Unknown Coach',
        email: anyAdmin?.email || '',
        avatarUrl: anyAdmin?.avatar_url || null,
        coachLevel: anyAdmin?.coach_level || 'account_coach',
        hasClientAccount: await hasClientAccount(anyAdmin?.id),
      })
    }

    return NextResponse.json({
      id: owner.id,
      name: owner.name || owner.email || 'Unknown Coach',
      email: owner.email || '',
      avatarUrl: owner.avatar_url || null,
      coachLevel: owner.coach_level || 'account_coach',
      hasClientAccount: await hasClientAccount(owner.id),
    })
  }

  // Get organizations
  const { data: orgs } = await adminClient
    .from('organizations')
    .select('id, name, slug, domain')
    .order('created_at', { ascending: true })

  // Get user counts per org
  const { data: users } = await adminClient
    .from('users')
    .select('id, organization_id, role, status, coach_level, name, email')

  const orgStats = (orgs || []).map(org => {
    const orgUsers = (users || []).filter(u => u.organization_id === org.id)
    const adminUsers = orgUsers.filter(u => u.role === 'admin')
    const accountCoach = adminUsers.find(u => u.coach_level === 'account_coach')
    return {
      ...org,
      totalUsers: orgUsers.length,
      admins: adminUsers.length,
      clients: orgUsers.filter(u => u.role === 'client').length,
      activeClients: orgUsers.filter(u => u.role === 'client' && u.status !== 'inactive').length,
      accountCoachId: accountCoach?.id || null,
      // Every coach in the org, so a super admin can view AS a specific one
      // (account coach first, then the rest by name).
      coaches: adminUsers
        .map(u => ({
          id: u.id,
          name: u.name || u.email || 'Unnamed coach',
          email: u.email || '',
          coachLevel: u.coach_level || 'account_coach',
        }))
        .sort((a, b) =>
          a.coachLevel === b.coachLevel
            ? a.name.localeCompare(b.name)
            : a.coachLevel === 'account_coach' ? -1 : 1
        ),
    }
  })

  // Get beta signups
  const { data: betaSignups } = await adminClient
    .from('beta_signups')
    .select('*')
    .order('created_at', { ascending: false })

  // Check activation status for each beta signup (does a user with that email exist?)
  const betaEmails = (betaSignups || []).map(s => s.email)
  const { data: activatedUsers } = await adminClient
    .from('users')
    .select('id, email, role, created_at')
    .in('email', betaEmails.length > 0 ? betaEmails : ['__none__'])

  // Also check Supabase auth for last_sign_in_at (indicates password has been set)
  const activatedUserIds = (activatedUsers || []).map(u => u.id)
  const authUserMap = new Map<string, { lastSignIn: string | null }>()
  for (const userId of activatedUserIds) {
    try {
      const { data: authUser } = await adminClient.auth.admin.getUserById(userId)
      if (authUser?.user) {
        authUserMap.set(userId, { lastSignIn: authUser.user.last_sign_in_at || null })
      }
    } catch {}
  }

  const activatedEmailMap = new Map(
    (activatedUsers || []).map(u => [u.email, {
      userId: u.id,
      role: u.role,
      activatedAt: u.created_at,
      hasSetPassword: !!authUserMap.get(u.id)?.lastSignIn,
    }])
  )

  const betaSignupsWithStatus = (betaSignups || []).map(signup => ({
    ...signup,
    activated: activatedEmailMap.has(signup.email),
    activatedUserId: activatedEmailMap.get(signup.email)?.userId || null,
    activatedAt: activatedEmailMap.get(signup.email)?.activatedAt || null,
    hasSetPassword: activatedEmailMap.get(signup.email)?.hasSetPassword || false,
  }))

  return NextResponse.json({
    organizations: orgStats,
    betaSignups: betaSignupsWithStatus,
    superAdmins: await (async () => {
      const { data: admins } = await adminClient
        .from('users')
        .select('id, email, name')
        .eq('is_super_admin', true)
        .order('name', { ascending: true })
      return admins || []
    })(),
  })
}

// POST /api/super-admin - Activate a beta signup as a coach
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const adminClient = await getAdminClient()

  // Verify super admin
  const { data: profile } = await adminClient
    .from('users')
    .select('is_super_admin')
    .eq('id', user.id)
    .single()

  if (!profile?.is_super_admin) {
    return NextResponse.json({ error: 'Super admin access required' }, { status: 403 })
  }

  const body = await request.json()
  const { action, signupId, organizationId, password } = body

  if (action === 'activate_coach') {
    if (!signupId) {
      return NextResponse.json({ error: 'signupId is required' }, { status: 400 })
    }

    // Get the signup record
    const { data: signup } = await adminClient
      .from('beta_signups')
      .select('*')
      .eq('id', signupId)
      .single()

    if (!signup) {
      return NextResponse.json({ error: 'Signup not found' }, { status: 404 })
    }

    // Check if user already exists (e.g. they're already a CLIENT of another
    // coach). With dual-role accounts, we must NOT reject them and must NOT
    // create a second auth identity — that corrupts their existing account.
    // Instead, grant coach capability in place and give them their own new
    // coaching organization, while leaving their client record + existing
    // coach assignments untouched.
    const { data: existingUser } = await adminClient
      .from('users')
      .select('id, role, has_coach_access')
      .eq('email', signup.email)
      .single()

    if (existingUser) {
      if (existingUser.role === 'admin' || existingUser.has_coach_access) {
        return NextResponse.json({ error: 'This email is already a coach/admin in the system.' }, { status: 400 })
      }

      // Create the coach's own isolated organization.
      const existingCoachSlug = signup.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      const { data: existingNewOrg, error: existingOrgError } = await adminClient
        .from('organizations')
        .insert({
          name: `${signup.full_name}`,
          slug: `fmc-${existingCoachSlug}-${Date.now().toString(36)}`,
          domain: 'firstmilecoach.com',
        })
        .select()
        .single()

      if (existingOrgError) {
        return NextResponse.json({ error: `Failed to create organization: ${existingOrgError.message}` }, { status: 500 })
      }

      const existingNewOrgId = existingNewOrg.id

      // Grant coach capability. Keep role='client' as their PRIMARY role so all
      // existing client queries keep working; has_coach_access unlocks the coach
      // side. Move their org to their OWN coaching org (their client capability
      // is preserved via the clients + client_coaches rows, which are org-agnostic).
      const { error: upgradeError } = await adminClient
        .from('users')
        .update({
          has_coach_access: true,
          organization_id: existingNewOrgId,
          coach_level: 'account_coach',
          access_level: 'all_clients',
        })
        .eq('id', existingUser.id)

      if (upgradeError) {
        return NextResponse.json({ error: upgradeError.message }, { status: 500 })
      }

      // Link the beta signup to the new org and seed the coach's exercise library.
      await adminClient
        .from('beta_signups')
        .update({ organization_id: existingNewOrgId })
        .eq('id', signupId)

      const existingSeed = await seedExerciseLibrary(adminClient, existingNewOrgId)
      if (!existingSeed.success) {
        console.error(`Failed to seed exercise library for org ${existingNewOrgId}:`, existingSeed.error)
      }

      return NextResponse.json({
        success: true,
        userId: existingUser.id,
        dualRole: true,
        message: `${signup.full_name} already had an account and is now also a coach with their own organization. They can switch between their coaching and client views after logging in — no new invite email needed.`,
      })
    }

    // Create a NEW organization for this coach (each beta coach is their own isolated account)
    const coachSlug = signup.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const { data: newOrg, error: orgError } = await adminClient
      .from('organizations')
      .insert({
        name: `${signup.full_name}`,
        slug: `fmc-${coachSlug}-${Date.now().toString(36)}`,
        domain: 'firstmilecoach.com',
      })
      .select()
      .single()

    if (orgError) {
      return NextResponse.json({ error: `Failed to create organization: ${orgError.message}` }, { status: 500 })
    }

    const newOrgId = newOrg.id

    // Update the beta_signups record with the new org ID
    await adminClient
      .from('beta_signups')
      .update({ organization_id: newOrgId })
      .eq('id', signupId)

    // Resolve the link base so invites from staging stay on staging (not prod).
    const { getProductionUrl } = await import('@/lib/email')
    const baseUrl = getProductionUrl(request.url)
    const redirectUrl = `${baseUrl}/auth/callback?next=/set-password`

    // Generate the invite link without sending Supabase's built-in email
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'invite',
      email: signup.email,
      options: {
        data: {
          name: signup.full_name,
          role: 'admin',
        },
        redirectTo: redirectUrl,
      },
    })

    if (linkError) {
      return NextResponse.json({ error: `Failed to generate invite link: ${linkError.message}` }, { status: 500 })
    }

    const newUserId = linkData.user.id

    // Build the confirmation URL using hashed_token pointing to our app's auth callback
    const hashedToken = linkData.properties.hashed_token
    const confirmationUrl = `${baseUrl}/auth/callback?token_hash=${hashedToken}&type=invite&next=/set-password`

    // Send our custom coach invite email via Resend
    const emailSent = await sendCoachInviteEmail({
      to: signup.email,
      coachName: signup.full_name,
      confirmationUrl,
      brand: 'first-mile',
      // Beta coach: replies to this email go to the Super Admin Inbox.
      replyToSuperAdmin: true,
    })

    if (!emailSent) {
      console.error(`Failed to send custom invite email to ${signup.email}, but user was created`)
    }

    // Update the users row with the NEW org, role, and coach settings
    await adminClient
      .from('users')
      .update({
        role: 'admin',
        name: signup.full_name,
        organization_id: newOrgId,
        coach_level: 'account_coach',
        access_level: 'all_clients',
      })
      .eq('id', newUserId)

    // Seed the default exercise library for this new coach's organization
    const seedResult = await seedExerciseLibrary(adminClient, newOrgId)
    if (!seedResult.success) {
      console.error(`Failed to seed exercise library for org ${newOrgId}:`, seedResult.error)
    }

    return NextResponse.json({
      success: true,
      userId: newUserId,
      message: `Organization "${signup.full_name}" created. Invite email sent to ${signup.email}.`,
    })
  }

  if (action === 'resend_invite') {
    const { signupId: resendSignupId } = body
    if (!resendSignupId) {
      return NextResponse.json({ error: 'signupId is required' }, { status: 400 })
    }

    // Get the signup record
    const { data: signup } = await adminClient
      .from('beta_signups')
      .select('*')
      .eq('id', resendSignupId)
      .single()

    if (!signup) {
      return NextResponse.json({ error: 'Signup not found' }, { status: 404 })
    }

    // Check if user exists (must have been activated already)
    const { data: existingUser } = await adminClient
      .from('users')
      .select('id')
      .eq('email', signup.email)
      .single()

    if (!existingUser) {
      return NextResponse.json({ error: 'This user has not been activated yet. Use Activate Coach instead.' }, { status: 400 })
    }

    // SAFETY: We do NOT delete-and-recreate the account to "resend" an invite —
    // that would erase all their data (and previously did). Instead we generate
    // a fresh recovery/setup link for the EXISTING account and email it.
    const { data: org } = await adminClient
      .from('organizations')
      .select('domain')
      .eq('id', signup.organization_id)
      .single()

    // Resolve the link base so links from staging stay on staging (not prod).
    const { getProductionUrl: getBaseUrl2 } = await import('@/lib/email')
    const baseUrl2 = getBaseUrl2(request.url)
    const redirectUrl = `${baseUrl2}/auth/callback?next=/set-password`

    // Generate a recovery link for the existing user (lets them set a password
    // without destroying their account).
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'recovery',
      email: signup.email,
      options: {
        redirectTo: redirectUrl,
      },
    })

    if (linkError) {
      return NextResponse.json({ error: `Failed to generate setup link: ${linkError.message}` }, { status: 500 })
    }

    const hashedToken = linkData.properties.hashed_token
    const confirmationUrl = `${baseUrl2}/auth/callback?token_hash=${hashedToken}&type=recovery&next=/set-password`

    // Send the invite/setup email
    await sendCoachInviteEmail({
      to: signup.email,
      coachName: signup.full_name,
      confirmationUrl,
      brand: getBrandFromDomain(org?.domain),
      // Beta coach: replies to this email go to the Super Admin Inbox.
      replyToSuperAdmin: true,
    })

    return NextResponse.json({
      success: true,
      message: `Setup link resent to ${signup.full_name} (${signup.email}). Their existing account and any data were left untouched.`,
    })
  }

  if (action === 'delete_account') {
    // SAFETY REWRITE (guards against wiping a live account when removing a
    // leftover beta signup):
    //   - By default, this deletes ONLY the beta_signups record.
    //   - It deletes the actual user account ONLY when deleteUserToo === true.
    //   - Even then, it REFUSES to delete a user who has a client record or
    //     logged workout data, unless force === true is explicitly passed.
    //     (This is exactly the case that destroyed a real client account when
    //     a super admin deleted an unused duplicate beta signup.)
    const { signupId: deleteSignupId, deleteUserToo, force } = body
    if (!deleteSignupId) {
      return NextResponse.json({ error: 'signupId is required' }, { status: 400 })
    }

    // Get the signup record
    const { data: signup } = await adminClient
      .from('beta_signups')
      .select('*')
      .eq('id', deleteSignupId)
      .single()

    if (!signup) {
      return NextResponse.json({ error: 'Signup not found' }, { status: 404 })
    }

    // Only touch the user account when explicitly asked (deleteUserToo === true).
    if (deleteUserToo === true) {
      const { data: existingUser } = await adminClient
        .from('users')
        .select('id, role')
        .eq('email', signup.email)
        .single()

      if (existingUser) {
        // GUARD: does this account have a client record? If so, deleting it
        // would destroy a real athlete's training history (their weeks,
        // workouts and logs all cascade from the client row and the auth user).
        // Refuse unless the caller explicitly confirms with force === true.
        const { data: clientRow } = await adminClient
          .from('clients')
          .select('id')
          .eq('user_id', existingUser.id)
          .maybeSingle()

        if (clientRow && force !== true) {
          return NextResponse.json({
            error: 'BLOCKED: This email belongs to an account that has a client record with training data. Deleting it would erase that athlete\'s history. Nothing was deleted. If you truly intend to delete the entire account and its data, resubmit with force = true.',
            blocked: true,
            hasClientRecord: true,
          }, { status: 409 })
        }

        // Safe (or force-confirmed) full account deletion.
        await adminClient.from('clients').delete().eq('user_id', existingUser.id)
        await adminClient.from('client_coaches').delete().eq('coach_id', existingUser.id)
        if (signup.organization_id) {
          await adminClient.from('templates').delete().eq('organization_id', signup.organization_id)
        }
        await adminClient.from('users').delete().eq('id', existingUser.id)
        await adminClient.auth.admin.deleteUser(existingUser.id)
        if (signup.organization_id) {
          await adminClient.from('organizations').delete().eq('id', signup.organization_id)
        }
      }

      // Remove the beta signup record too and report full deletion.
      await adminClient.from('beta_signups').delete().eq('id', deleteSignupId)
      return NextResponse.json({
        success: true,
        message: `${signup.full_name} (${signup.email}) and their account have been completely deleted.`,
      })
    }

    // DEFAULT: delete only the beta signup record — never the user account.
    await adminClient
      .from('beta_signups')
      .delete()
      .eq('id', deleteSignupId)

    return NextResponse.json({
      success: true,
      message: `Removed the beta signup for ${signup.full_name} (${signup.email}). Their login and any client data were left untouched.`,
    })
  }

  if (action === 'impersonate') {
    const { userId: targetUserId } = body
    if (!targetUserId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 })
    }

    // Get the target user's organization
    const { getOrgIdForUser } = await import('@/lib/org')
    const targetOrgId = await getOrgIdForUser(adminClient, targetUserId)

    if (!targetOrgId) {
      return NextResponse.json({ error: 'Target user has no organization' }, { status: 404 })
    }

    // Get target user's name for display
    const { data: targetUser } = await adminClient
      .from('users')
      .select('name, email')
      .eq('id', targetUserId)
      .single()

    // Keep View As on the same deployment that initiated it, so preview
    // testing does not silently jump to production.
    const impersonateUrl = new URL('/admin', request.url)
    impersonateUrl.searchParams.set('superadmin', 'true')
    impersonateUrl.searchParams.set('org', targetOrgId)
    impersonateUrl.searchParams.set('coach', targetUserId)

    return NextResponse.json({
      success: true,
      url: impersonateUrl.toString(),
      targetName: targetUser?.name || targetUser?.email || 'Unknown',
    })
  }

  if (action === 'add_super_admin') {
    const { email } = body
    if (!email) return NextResponse.json({ error: 'Email is required' }, { status: 400 })

    // Find user by email
    const { data: targetUser } = await adminClient
      .from('users')
      .select('id, email, name, is_super_admin')
      .eq('email', email.toLowerCase().trim())
      .single()

    if (!targetUser) {
      return NextResponse.json({ error: `No user found with email ${email}` }, { status: 404 })
    }

    if (targetUser.is_super_admin) {
      return NextResponse.json({ error: `${email} is already a super admin` }, { status: 400 })
    }

    const { error: updateError } = await adminClient
      .from('users')
      .update({ is_super_admin: true })
      .eq('id', targetUser.id)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    return NextResponse.json({ message: `${email} is now a super admin` })
  }

  if (action === 'remove_super_admin') {
    const { userId } = body
    if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 })

    // Don't let someone remove themselves
    if (userId === user.id) {
      return NextResponse.json({ error: "You can't remove your own super admin access" }, { status: 400 })
    }

    const { error: updateError } = await adminClient
      .from('users')
      .update({ is_super_admin: false })
      .eq('id', userId)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    return NextResponse.json({ message: 'Super admin access removed' })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}

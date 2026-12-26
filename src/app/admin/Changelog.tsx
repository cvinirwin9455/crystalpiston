"use client";

import { useState, useEffect } from "react";

// Last time the changelog was updated — used for "new updates" badge
export const CHANGELOG_LAST_UPDATED = "2026-12-26T20:45:00Z";

const updates = [
  {
    date: "December 26, 2026",
    items: [
      { area: "Admin", text: "Fixed: 'Add workout to <day>' in Edit Week now works. Before, clicking it on a day that already had a workout appeared to do nothing (it quietly added a hidden rest entry), and on a rest day it just added another Rest. So adding a double workout, such as a run plus a video workout, replaced the existing workout instead. Now a new blank workout card appears on that day, you choose its type and fill it in, and it is saved when you click Save Changes. Discard throws it away, and the new card can be moved to a different day before you save. Nothing reaches your client until you save." },
      { area: "Admin", text: "NEW: Each workout in Edit Week has a Remove button. The workout is crossed out and removed when you click Save Changes, and Undo brings it back. Workouts that are already completed, matched to a Strava activity, or on an in-person session day cannot be removed here." },
      { area: "Admin", text: "Fixed: Adding a workout in Edit Week no longer discards other changes you had made but not yet saved." },
      { area: "Client", text: "Fixed: A Strava run that the app thought might be your planned workout showed the run's name on the workout but none of its data, and there was no way to confirm it, so you had to type your distance and pace by hand. Now the run appears under the workout with a 'Yes, this is the same workout' button and shows its distance, and the workout is only marked as synced once the match is confirmed." },
      { area: "Client", text: "Improved: For workouts with timed intervals (for example 4 x 4 minutes), a Strava run at least as long as the planned minimum distance now completes the workout automatically with your distance, pace and heart rate, when it is the only run planned that day. Runs flagged as a Workout on Strava are recognised as speed sessions." },
      { area: "Admin", text: "Fixed: Your clients' Strava runs for timed-interval workouts now sync their distance, pace and heart rate onto the planned workout instead of leaving it empty with only the run's name." },
    ],
  },
  {
    date: "December 2, 2026",
    items: [
      { area: "Client", text: "Fixed: A Strava run for a workout with timed intervals (for example 4 x 4 minutes) could show up as an Extra instead of matching your planned workout, because the timed parts were not counted as distance. Those runs now match the planned workout, or ask you to confirm it when it is less clear." },
      { area: "Client", text: "Fixed: Renaming an activity on Strava no longer unlinks it from the workout it was matched to." },
      { area: "Admin", text: "Fixed: Your clients' Strava runs for workouts with timed intervals now match the planned workout instead of appearing as an Extra. Renaming an activity on Strava also no longer unlinks it from the workout." },
    ],
  },
  {
    date: "December 1, 2026",
    items: [
      { area: "Admin", text: "Improved: New beta coaches can now reply to their welcome email with questions, and the email tells them so. Their reply reaches the First Mile Coach team directly." },
      { area: "Admin", text: "Improved: The welcome email for new coaches now says clearly that the set-up link works once and expires 24 hours after it is sent. It also explains what to do if it has expired: go to the Forgot password page and enter your email to get a fresh link straight away, without needing to ask for a new invite." },
      { area: "Client", text: "Improved: When your coach sets up your account, the email now says clearly that the link expires 24 hours after it is sent, and how to get a fresh link from the Forgot password page if it has expired." },
    ],
  },
  {
    date: "November 29, 2026",
    items: [
      { area: "Admin", text: "Fixed (Super Admin): Text typed into boxes on the Super Admin page, such as the message to a coach, could be invisible (white on white) when the app was in dark mode. It now shows in dark text." },
      { area: "Admin", text: "Fixed: The week of Dec 28 to Jan 3 could still be blocked as outside the plan when a plan is longer than a year (for example Jan 2026 to Jan 2027). Every week inside a plan now saves, whatever the plan length, and weeks outside the plan are still blocked." },
    ],
  },
  {
    date: "November 27, 2026",
    items: [
      { area: "Admin", text: "NEW: You now get an email when a client completes their health assessment, with a button to open your dashboard. If you asked a client to review their assessment, you get an email when they finish updating it. It follows your notification settings, including any custom email addresses, and a client re-saving an assessment they already completed does not send another email." },
      { area: "Admin", text: "Fixed: Creating a week in January or later was blocked with 'This week falls outside the active plan dates' when the plan runs past New Year (for example November to May). The app was reading the week as this year's January instead of next year's. Weeks across the New Year now save normally, and after publishing, the app now takes you to the right week." },
      { area: "Admin", text: "Fixed: A day set to Rest could still show a leftover workout, for example 'Rest' together with '1 x 10mi'. This happened when you built a run in Create Week and then changed that day to Rest. Changing a day's type now clears what you had built for the old type, and a Rest day is always saved as a plain rest day." },
      { area: "Marketing", text: "Improved: The phone number is now required on your application form (the /join link), so every applicant gives you a way to reach them. International numbers are fine. Applications that came in earlier without a number are unchanged." },
    ],
  },
  {
    date: "November 21, 2026",
    items: [
      { area: "Admin", text: "NEW: Choose the currency for your whole account. Go to Account Preferences and pick US Dollar, British Pound, Euro, Australian Dollar, New Zealand Dollar or Canadian Dollar. Plan costs, payments, balances, Total Collected and Outstanding, and your package prices all show in that currency instead of always showing dollars. New packages use it automatically. Amounts are not converted when you switch, so 100 stays 100 in the new currency. Only the account owner can change it." },
      { area: "Client", text: "NEW: The payment status and plan costs on your dashboard now show in your coach's currency (for example pounds or euros) instead of always showing dollars." },
      { area: "Admin", text: "NEW (Super Admin): Red unread counts now show on the Beta Signups, Inbox and Feedback & Bugs tabs. A tab shows a number only for items you haven't opened yet, and each new item has a red dot until you open it, then the dot goes away. Beta Signups only counts people still waiting to be activated, so signups you've already handled no longer show a number." },
      { area: "Client", text: "Fixed: Strava activities that aren't distance workouts, like CrossFit, gym sessions, yoga and swims, no longer show a nonsense pace such as '100077:21/mi'. They now just show the time. Runs and walks look the same as before." },
      { area: "Admin", text: "Fixed: The same pace fix applies to your clients' Strava workouts and to the 'completed' emails you get. Those emails also no longer repeat the workout name twice when the Strava name matches it." },
      { area: "Admin", text: "Fixed: Marking a feedback item as Implemented no longer posts your reply to the reporter on this What's New page. Replies are for the person who reported it. If you do want to announce a fix to everyone, tick 'Also post an announcement to What's New' and write the announcement text." },
    ],
  },
  {
    date: "November 20, 2026",
    items: [
      { area: "Client", text: "Fixed: Strava runs that sometimes didn't show up are now picked up much more reliably. Two things changed. New activities are now delivered more dependably right after you finish. And when you open the app, it now double-checks your last 7 days of Strava (it used to check only the last 24 hours), so a run that was missed no longer stays missing just because you didn't open the app the next day. If you ever need to pull in older activities, you can still use 'Import history' in the Strava section of your Account." },
      { area: "Admin", text: "Improved: The same Strava fix applies to your clients. Their runs reach their plans more reliably, so more workouts complete automatically with the real distance and pace, and fewer get marked complete by hand with no data." },
    ],
  },
  {
    date: "November 18, 2026",
    items: [
      { area: "Admin", text: "NEW: Save any week you've already built as a template. Until now a template could only be made while you were still drafting a week. Now, in a client's Training & Logs, click 'Save as template' next to any week, whether it's a past, current or future week. Give it a name (and an optional category) and it's saved to your Templates, ready to load for any client. It copies the programming only: the workouts, focus and weekly message. Your client's logs and Strava data are never copied. If your client had moved workouts around during the week, the template uses the days you originally programmed. The weekly message and workout notes are copied word for word, so edit them after loading if they mention a specific client." },
    ],
  },
  {
    date: "November 17, 2026",
    items: [
      { area: "Admin", text: "NEW: Your in-progress week is now autosaved. While you build a week in Create Week, a copy is saved automatically on the device you're using. If you close the tab by accident, refresh, or click away and come back, Create Week shows 'You have an unsaved plan' with Restore and Discard buttons, so you don't lose your work. The saved copy is removed once you save, publish or cancel the week. It's kept on that computer only, so it won't appear on a different device." },
      { area: "Admin", text: "Fixed: Switching to a different client now always starts Create Week fresh. Before, a draft you were editing could stay attached to the form when you switched clients, which could cause the wrong client's draft to be replaced when you published." },
      { area: "Admin", text: "NEW: Move a workout to a different day while you're editing a week, just like your clients can. In Edit Week, drag a workout by its grip (the dots marked 'Drag') and drop it on another day, or use the 'Move to another day' button, which also works on phones. The workout shows up on its new day right away and is saved when you click Save Changes (Cancel undoes it, and 'Undo' puts it back). If your client had already moved that workout themselves, your change replaces theirs, so their 'Reset Week' won't pull it back to the old day. Workouts that are already completed, matched to Strava, or on an in-person session day can't be moved, and in-person days won't accept a drop. For in-person days, change the session on the Sessions tab instead." },
    ],
  },
  {
    date: "November 10, 2026",
    items: [
      { area: "Admin", text: "Improved: The 'Start date has passed' warning on a client's Account tab now only appears when it's useful. If you've already published training for the week the plan was set to start, the client clearly started on time, so the warning stays hidden. It still shows when nothing was published that week (for example a client who started late), and you can now tap 'Dismiss' to hide it for that plan, or 'Adjust dates' to fix the start date." },
    ],
  },
  {
    date: "October 23, 2026",
    items: [
      { area: "Admin", text: "Fixed (Super Admin): 'Switch to My Training' now only appears when the coach you're viewing actually has their own client account. Before, it showed based on YOUR account, so viewing a coach-only account (no client side) still offered it and dropped you into your own training. Now it reflects the viewed coach." },
    ],
  },
  {
    date: "October 22, 2026",
    items: [
      { area: "Admin", text: "Fixed (Super Admin): Viewing as a coach now fully replicates that coach's account. The 'Super Admin' link no longer shows in the menu while you're viewing, the Coaches list shows the viewed coach's team (not you), and the 'You' tag and role-based menu items now follow the coach you're viewing. Exit using the red banner to return to your own account." },
      { area: "Admin", text: "NEW (Super Admin): When a coach account has more than one coach, you can now pick which specific coach to view as. Each org card lists its coaches with their own 'View as' and 'Message' buttons, so you can step into any coach — not just the account owner." },
      { area: "Admin", text: "Fixed (Super Admin): When you view a coach's account and add a plan for one of their clients, the package picker now shows THAT coach's packages — not yours. Previously it fell back to your own packages, Stripe status, and charges. Now the Add Plan flow fully reflects the coach you're viewing, so plans and charges are created under their account." },
      { area: "Admin", text: "Fixed: A new session package now shows the correct remaining balance. Before, a fresh block of in-person sessions could show sessions as already 'used' because it was counting sessions from the client's earlier plans. Now a package's remaining count only reflects sessions that happen after it was purchased, so a new 10-session package correctly reads 10 remaining." },
    ],
  },
  {
    date: "October 19, 2026",
    items: [
      { area: "Client", text: "Fixed: Your dashboard now shows your actual coach's name and photo at the top. If you had more than one coach and none was marked as your main one, it used to show a generic 'Your Coach' placeholder — now it falls back to your assigned coach so you always see who you're working with." },
      { area: "Admin", text: "Fixed: Adding a plan with 'Collect manually' no longer asks you to connect Stripe. Previously, creating a plan on a client's Account tab would show a 'Connect your Stripe account' error even when you'd chosen to collect payment yourself — now the plan is created right away and you log what you collect with 'Log Payment'. (Connecting Stripe is only needed if you want to send a payment link.)" },
      { area: "Admin", text: "NEW: Packages now has its own spot in the menu. Instead of living down on the Applications tab, 'Packages' is its own menu item so it's easier to find and manage. Set up everything you charge for — give each package a name, price, and whether it's a monthly (recurring) or one-time charge, add a short description, cap how many clients can be on it, and turn packages on or off without deleting them." },
      { area: "Admin", text: "NEW: Monthly packages can use split pricing. For a recurring package you can now set it up as a simple monthly amount, or split it into pieces (for example a base coaching fee plus an optional add-on) so the pricing you show matches how you actually bill." },
      { area: "Admin", text: "NEW: Attach a program template to a package. When you set up a package you can link one of your saved program templates to it, so the plan that goes with that offering is ready to use. Deleting a template now also warns you if it's attached to a package so you don't remove something still in use." },
      { area: "Admin", text: "Improved: Clearer labels across the app — 'Strength' is now grouped under Cross-Training where it belongs, and coaching types read as 'Personal Training' and 'In-Person' so what you offer is easier to describe to applicants." },
      { area: "Marketing", text: "NEW: Better application funnel. Your public application page (firstmilecoach.com/join/your-link) now walks applicants through choosing what kind of coaching they want and how they'd like to train, shows your packages so they can pick one, and includes an 'I'm not sure yet' path for people who want guidance before committing. You see exactly what they picked in the application details." },
      { area: "Marketing", text: "NEW: Your /join link now shows a proper preview when shared. When you paste your application link into Instagram, a text, or an email, it now shows YOUR name, headline, and photo in the link preview instead of a generic First Mile card — so it looks like your page, not ours." },
      { area: "Admin", text: "Note: Online card payments through your application link are built and coming soon. For now you keep arranging payment your usual way after you accept an applicant — the Packages you set up just describe and display your pricing." },
    ],
  },
  {
    date: "October 13, 2026",
    items: [
      { area: "Admin", text: "Fixed: Cross-training, Strength, HIIT, and other non-running workouts no longer incorrectly show mileage. Previously, if a workout had leftover distance data from a template or copy operation, it would display as '5mi' even on strength workouts. Now only Run and Walk workouts display distance — everything else shows the exercises or description as intended." },
      { area: "Client", text: "Same fix for the client dashboard — non-running workouts no longer show a mileage value when they shouldn't." },
      { area: "Admin", text: "NEW: Packages. There's now a 'Packages' area where you set up the things you charge for — give each a name, price, and whether it's a monthly (recurring) or one-time charge. You can add a short description, cap how many clients can be on a package (e.g. limit a premium plan to 5), and turn packages on/off without deleting them. This replaces the old free-text pricing box with a proper list. (This is step 1 of adding real payments to signups — collecting money comes in a later update.)" },
      { area: "Marketing", text: "NEW: Your packages now show on your public application page (firstmilecoach.com/join/your-link) so people can see your pricing before they apply. Each package shows its name, description, and price. If you haven't added packages yet, your existing pricing text still shows as before." },
      { area: "Marketing", text: "NEW: Applicants can now select which package they want. When you have packages set up, the application form shows a 'Which package are you interested in?' picker where they choose one of your packages — no more free-text guessing. When you view an application, you'll see exactly which package they selected along with the price. (Coaches without packages still get the free-text field.)" },
    ],
  },
  {
    date: "October 12, 2026",
    items: [
      { area: "Admin", text: "Fixed: A single Strava run could show up as 'completed' on TWO workouts on the same day — for example a 13-mile run appearing on both the planned Long Run AND an Easy Run that day, with the 4-mile Easy Run suddenly reading 13 miles. The app now makes sure one Strava activity is only ever counted toward one workout, so your clients' days no longer double-up." },
      { area: "Admin", text: "NEW: You can now undo a completed/Strava-synced workout. On any completed workout in a client's Training & Logs, there's a small '↩ Mark not done' button (it says '↩ Unlink Strava & mark not done' when a Strava run is attached). It clears the completion and unlinks the Strava run so the workout can be moved or edited again. The Strava run itself isn't deleted — it comes back as an unmatched activity you can re-match to the right workout or dismiss. Handy when a run got matched to the wrong day/workout." },
      { area: "Client", text: "NEW: Clients can undo a completed workout themselves. On a completed workout in their plan, there's a small '↩ Mark not done' button ('↩ Unlink & undo' when Strava synced it). It un-marks the workout and detaches the Strava run (the run isn't lost — it returns as an activity to re-match), so the client can then move it to the correct day or re-log it." },
    ],
  },
  {
    date: "October 1, 2026",
    items: [
      { area: "Admin", text: "NEW: Your application page now works for any kind of coaching, not just running. In 'Edit page & link' you choose what you offer — Running coaching, Personal training, or both — and whether you offer Programming only (remote), In-person training, or both. Applicants only ever see the options you actually offer." },
      { area: "Admin", text: "NEW: The application form adapts to what the applicant picks. When someone chooses what they're interested in and how they'd like to train, the form reveals the right questions for that: running questions (mileage, target race, PRs) for running, training questions (goal, experience, equipment/gym access) for personal training, and location + sessions-per-week for in-person. Everyone still answers the shared questions (goals, availability, injuries, why they want coaching). You'll see all of their selections and answers in the application details." },
    ],
  },
  {
    date: "September 30, 2026",
    items: [
      { area: "Admin", text: "NEW: Your own public application link. You now get a single link (e.g. firstmilecoach.com/join/your-name) that you can copy and paste into your social media bios, posts, or DMs. When someone clicks it, they see a page describing what you offer (you can write your own headline, description, and plans/pricing) and fill out a short application — their name, email, phone, age, running experience, goals, target race, availability, PRs, injuries, and why they want coaching. No account is created at this stage; it just comes to you as a request" },
      { area: "Admin", text: "NEW: 'Applications' inbox. Everyone who applies through your link shows up under a new Applications section in your menu, with a count badge so you can see at a glance how many are waiting. You review each application and either Accept — which creates their First Mile client account, assigns them to you, and emails them to set a password (exactly like adding a client yourself) — or Decline, which quietly archives it and sends them nothing. You stay fully in control of who becomes a client. (Taking payment through the link is a planned follow-up; for now you arrange payment your usual way after accepting.)" },
    ],
  },
  {
    date: "September 27, 2026",
    items: [
      { area: "Admin", text: "Fixed (Super Admin — important safety fix): Deleting a beta signup can no longer wipe a real account. Previously, deleting a signup (or clicking 'Resend Invite') could delete the matching person's entire login and client data — including their training history. Now the Delete button offers two clear choices: 'Remove beta signup only' (safe — keeps their login and data) or 'Delete entire account & all data' (which now requires typing the email to confirm and is blocked automatically if the account has client data). 'Resend Invite' no longer deletes and recreates the account — it just sends a fresh setup link." },
    ],
  },
  {
    date: "September 26, 2026",
    items: [
      { area: "Admin", text: "New (Super Admin): You can now message a coach directly from the Coaches tab — even one who hasn't started anything yet. Click 'Message' on a coach, write a subject and note, and it emails them from hello@firstmilecoach.com. The coach can simply reply by email, and their reply lands in your Super Admin Inbox as a conversation." },
      { area: "Admin", text: "New: On a client whose invite is still pending, there's now a 'Copy Invite Link' button next to 'Resend Invite'. It gives you a one-time setup link you can send the client directly (text, WhatsApp, your own email) — handy when their email provider is blocking our invite emails." },
      { area: "All", text: "Improved: Account setup / invite emails now include a reply-to address (hello@firstmilecoach.com) and a plain-text version alongside the styled email. This helps them get through stricter business email servers that were silently filtering them." },
      { area: "Admin", text: "Fixed: Activating a beta coach whose email is already a client account no longer errors or corrupts their account. Instead, that person is granted their own coaching organization while keeping their existing client account and coach — one login now works as both. Previously this required signing up with a different email address." },
      { area: "Admin", text: "Improved: Super Admin 'View as' now fully replicates the coach's account — their name and profile photo are shown throughout the header and sidebar instead of the super admin's, so the view looks exactly like the coach's own account. Only the red banner at the top indicates a super admin is behind the scenes." },
      { area: "Admin", text: "Fixed: When a super admin adds a new client (or resends an invite) while viewing as a coach, the client is now created under THAT coach's account and the invite email is sent from that coach's name — previously it was incorrectly attached to the super admin's own account. Resent invites are now always branded and named after the client's actual assigned coach." },
      { area: "Admin", text: "Improved: The red 'Super Admin View' banner no longer covers the top of the dashboard while you're viewing a coach's account — the page content now sits below the banner so nothing is hidden. The banner also shows which coach you're viewing." },
      { area: "Admin", text: "Improved: The banner's 'Dismiss' button is now labeled 'Exit Coach View' to make it clear that it stops viewing as the coach and returns you to your own account (it isn't just hiding the banner)." },
      { area: "Admin", text: "Fixed: When a super admin chooses 'View as' for another coach, the dashboard now consistently shows that coach's own clients, drafts, payment totals, upcoming sessions, and pending session requests. Previously, the coach name could change while Crystal's account data remained on screen. Switching out of the super-admin view now also reloads the correct account cleanly." },
    ],
  },
  {
    date: "September 22, 2026",
    items: [
      { area: "Admin", text: "Fixed: The coach dashboard's 'Drafts Ready to Publish' section now shows the correct running mileage when a draft includes swimming. Previously, a 5,000 m swim was accidentally added as 5,000 miles, making a 36.95-mile week appear as 5,036.95 miles. Dashboard totals now count only runs and walks, while swimming stays in meters." },
    ],
  },
  {
    date: "September 21, 2026",
    items: [
      { area: "All", text: "Fixed: Swimming distances now stay in meters everywhere. A swim entered as 5,000 m will show as 5,000 m in saved templates, Create Week, Drafts, Training & Logs, and the client's plan — it will no longer appear as 5,000 miles or 3,106.86 miles. Swimming also stays separate from running mileage totals, and program templates now include the correct swim subtype and meter controls." },
      { area: "Admin", text: "Fixed: Training weeks containing swimming or other non-running workouts no longer fail with a 'numeric field overflow' message. Swimming distances entered in meters are now stored safely and still display in meters, hidden leftover distances are cleared from workouts that do not use mileage, and any genuinely invalid distance now identifies the affected day so it is easy to correct." },
      { area: "Admin", text: "Fixed: When building a structured run, you can now erase the default recovery distance and type a new number normally. Previously, deleting the default '1' made the recovery field disappear and then reset back to '1', forcing you to work around it. This fix applies anywhere structured runs are built or edited, including client weeks and saved templates." },
      { area: "Admin", text: "Fixed: Creating a client's training week no longer appears to do nothing or leaves behind an empty week that blocks you from trying again. If any part of the week cannot be saved, the incomplete copy is removed automatically and you'll see a clear message explaining what happened. The save buttons also show when they're working and prevent accidental double-clicks." },
    ],
  },
  {
    date: "September 15, 2026",
    items: [
      { area: "Marketing", text: "Simplified: The firstmilecoach.com pages (home, features, FAQ) now have a single 'Log In' button instead of separate 'Coach Login' and 'Client Login' buttons. Since one login can now be a coach, a client, or both, the app automatically sends you to the right place after you log in — so there's no need to pick which kind of login you are. Cleaner on mobile too." },
      { area: "All", text: "NEW: One login can now be BOTH a coach and a client. If someone you coach also wants their own coaching account (or a coach wants to be coached themselves), they no longer need two separate email addresses — the same login can carry both. After they log in, they pick which side they want to open — 'Coaching' (manage their clients) or 'My Training' (their own plan) — and a 'Switch to Coaching / Switch to My Training' option in the account menu lets them flip between the two anytime. People who only have one account see no change at all" },
      { area: "Admin", text: "NEW: Adding an existing account as a coach or client just works now. If you invite someone as a coach and that email is already a client in the system, they're simply granted coach access on their existing login (no duplicate account, no error). The same goes the other way: adding an existing coach as a client attaches a client account to their login and assigns you as their coach. They keep their password and can switch views after logging in" },
    ],
  },
  {
    date: "September 12, 2026",
    items: [
      { area: "Admin", text: "Fixed: In-person sessions no longer quietly disappear from your active list when their time passes. Before, once a session's date/time went by, it dropped into History even if you never marked what happened — so sessions you still needed to deal with were easy to miss. Now a session stays in the client's 'Upcoming' list for as long as it's still marked 'Scheduled', no matter how old it is. It only moves to History once you've actually resolved it (marked it Completed, No-Show, Cancelled, etc.)" },
      { area: "Admin", text: "NEW: 'Needs action' flag for overdue sessions — any scheduled session whose time has already passed but hasn't been marked yet now shows an amber '⏰ Needs action' badge and sorts to the top of the client's Upcoming list, so the ones you've overlooked are front and center" },
      { area: "Admin", text: "Fixed: The dashboard's Upcoming Sessions widget had the same problem — it only ever showed the next 7 days, so past-due sessions you hadn't marked never appeared there at all. Now those overdue sessions show in a pinned '⏰ Needs Action · Overdue' group at the top of the widget (with the date they were scheduled), so you can clear them right from your dashboard" },
      { area: "Admin", text: "Improved: The dashboard sessions widget now has the full set of quick actions on every session — Mark Complete, No-Show, Cancel (charged), and Cancel (no charge) — matching what you get on the client's Sessions tab, so you can fully resolve a session without opening the client" },
    ],
  },
  {
    date: "September 6, 2026",
    items: [
      { area: "Marketing", text: "Updated: The public FAQ (firstmilecoach.com) now covers in-person coaching — new questions on using the platform for in-person/hybrid training, how session scheduling and packages work, and how in-person reschedule requests differ from moving an online workout. The features list and 'who it's for' answer now mention in-person session management too" },
      { area: "Admin", text: "Fixed: Exercises added to the library (including ones added for all coaches by the admin) now show up when you type to add an exercise while building a workout. Previously, if an exercise wasn't tagged with a matching workout-type category, it would appear in the Exercise Library list but not in the workout builder's search. Now typing a name always finds any matching exercise, and untagged exercises show up everywhere" },
      { area: "Admin", text: "Updated: The Coach Guide now has a full 'Session Management' section covering billing modes (Programming / Per Session / Hybrid), session packages and balances, recurring schedules and one-off sessions, in-person vs remote day tagging, and how to handle client reschedule/cancel requests" },
      { area: "Client", text: "Updated: The Help Center now has articles on in-person sessions — where to see your session time and location, and how to use 'Can't attend?' to request a reschedule (offering up to 3 times that work for you) or a cancel" },
      { area: "Client", text: "Fixed: The client Account → Notifications section no longer says 'Choose which emails you receive from Pistol Performance' for First Mile Coach users — it now just reads 'Choose which emails you receive,' which is correct for every coach's brand" },
    ],
  },
  {
    date: "September 5, 2026",
    items: [
      { area: "Admin", text: "Improved: On the Manage Coaches page, the 'Invite New Coach' form is now collapsed by default and tucked behind a button. The page opens straight to your list of current coaches, and when you want to add someone you just click 'Invite New Coach' to expand the form. This keeps the page cleaner and less cluttered, especially on mobile" },
      { area: "Admin", text: "NEW: In-person days are now marked on your Training & Logs view. For clients on 'Per session' or 'Hybrid' billing, any day that has a scheduled in-person session now shows a blue '🏋️ In-Person' badge (both on the collapsed day header and on the workout itself), while remote days show a '📱 Remote' badge. This matches what you already see on Create Week and what the client sees on their plan, so you can tell at a glance which programmed days are in-person vs online. Rest days are never marked in-person" },
      { area: "Admin", text: "Improved: In-person days on Training & Logs now show the session's details. The collapsed day header shows a compact '🏋️ In-Person · 9:00 AM' badge, and when you expand the day there's a blue banner with the full time, duration, location, and session type. No need to jump to the Sessions tab to see when and where you're meeting the client" },
      { area: "Client", text: "NEW: Clients now see the time and location of their in-person sessions on their Training plan. The in-person badge shows the time (e.g. '🏋️ In-Person Session · 3:00 PM') and a line underneath shows the time and where to meet (📍 location), so they know exactly when and where to show up" },
      { area: "Client", text: "NEW: When a client can't make an in-person session and asks to reschedule, they now offer up to 3 dates & times that DO work for them (instead of proposing a single time). The first option is pre-filled with their current session day/time so they only have to tweak it. This gives you clear options to choose from" },
      { area: "Admin", text: "NEW: Reschedule requests are now a simple yes/no. When a client requests a reschedule, the request banner on the Sessions tab lists each time they offered as its own 'Confirm' button — one tap moves the session to that time and the client gets an email confirming the new slot. You also get 'Pick a different time' (opens the edit form) and 'None of these work (cancel session)', which cancels the session with no charge and emails the client to reach out to you to find a new time. No more manually editing the session and separately dismissing the banner" },
      { area: "Admin", text: "Improved: Cancel requests from clients now have clear one-click actions in the banner too — 'Cancel (no charge)', 'Cancel (charge)', or 'Decline (keep session)'" },
    ],
  },
  {
    date: "September 4, 2026",
    items: [
      { area: "All", text: "Fixed: When a client has two similar workouts on the same day (e.g. a 10-mile run and a 6-mile run), a synced Strava activity now attaches to only the CLOSEST matching workout by distance — not both. Previously the same Strava run's data could show on both workouts. Programmed workouts still sync with Strava as normal; the activity just lands on the one it actually matches" },
      { area: "Admin", text: "Fixed: Rest days (and days where a client moved their workout to another day) now show on your Training & Logs view. Before, if a day had no workout — e.g. the client moved Saturday's long run to Friday — that day disappeared entirely from your view, so it looked like a day was missing. Now every day of the week shows, with empty days marked as a 'Rest Day', matching what the client sees on their plan" },
      { area: "All", text: "Fixed: When a client moves a workout onto one of their rest days, that day no longer shows both the workout AND a leftover 'Rest' entry. The day now correctly shows just the workout (on both your view and the client's), and the day the workout came from shows as a rest day" },
      { area: "All", text: "Fixed: A completed workout that was matched to a Strava activity no longer appears twice on the same day. When a Strava run was linked at the time you published a week, it could show once as the completed programmed workout and again as a separate 'Auto-synced from Strava' entry. It now shows as a single completed workout with the Strava data. This also stops the duplicate from being created going forward" },
      { area: "Client", text: "Fixed: In-person session days now show correctly on the client's training plan. Previously, if a client had a schedule and paid sessions AND a training plan assigned, every day was being shown as a remote/online day — even the days that were actually booked in-person sessions. Now, any day with a scheduled in-person session is correctly marked as in-person (so it's locked from being moved and shows the 'request cancel/reschedule' option), while all other days remain remote as expected" },
      { area: "Admin", text: "Fixed: A rest day is never treated as an in-person session anymore. Before, if a client's schedule had an in-person session land on a day the training program marked as 'Rest', that rest day was wrongly shown as an in-person session (on both your Create Week screen and the client's plan). Now a rest day always stays a remote rest day" },
      { area: "Admin", text: "NEW: Scheduling conflict warning — if you have an in-person session booked on a day your program says is a rest day, the Create Week screen now shows an amber '⚠️ Session scheduled on a rest day' badge on that day, so you can spot the mismatch and fix either the schedule or the plan. If you give that day a real workout, it automatically becomes an in-person day again" },
      { area: "Admin", text: "NEW: Rest-day check when scheduling — the Sessions tab now warns you up front, as you pick days. If the client has a training program assigned and you try to set a recurring schedule (or add a one-off session) on a day the program treats as a rest day, you'll see an amber heads-up showing which day clashes and in how many program weeks (e.g. 'Monday is a rest day in 3 of 4 weeks'). It's a warning only — you can still save, or pick a different day. This catches the conflict before you ever get to building the week" },
      { area: "Admin", text: "NEW: Structured workouts in Program Templates — the multi-week Program Template builder now has the same detailed workout builders as Create Week and Week/Day templates. You can build structured runs (intervals, tempo, warm-up/cool-down with auto-calculated distance) and structured strength/HIIT/cross-training/stretching workouts (exercises, sets, reps, weight, rest) directly in each program week. Added Strength, HIIT, and Swim as workout types too. When a program auto-loads into a client's week, all that structure now carries through" },
      { area: "Admin", text: "Fixed: The coach menu views (Manage Coaches, Templates, Exercise Library, Coach Guide, What's New, Account Preferences) now have a 'Back to Dashboard' button on desktop. Previously, opening one of these from the top-left menu left you stuck with no way back to your dashboard without reloading" },
      { area: "Admin", text: "Improved: The 'Back to Dashboard' button now stays pinned to the top of these coach menu views as you scroll, so it's always easy to get back — even from the bottom of a long list like Manage Coaches" },
    ],
  },
  {
    date: "August 31, 2026",
    items: [
      { area: "Admin", text: "NEW: Session Management for in-person coaching — you can now track face-to-face training sessions right inside the app. Each client has a Sessions tab showing their upcoming sessions, session history, and their session balance (how many they've paid for vs. used)" },
      { area: "Admin", text: "NEW: Billing modes per client — when you create a plan you can choose how the client pays: 'Programming only' (they pay for your online programming, same as before), 'Per session' (they pay for in-person sessions), or 'Hybrid' (both). Existing clients stay on 'Programming only' automatically, so nothing changes for them" },
      { area: "Admin", text: "NEW: Session packages — sell blocks of sessions up front. Enter how many sessions a client bought and how much they paid, and the app tracks the balance as sessions are used. Owed vs. paid is tracked separately from your programming payments" },
      { area: "Admin", text: "NEW: Recurring schedules — set a repeating pattern (e.g. every Monday and Thursday) and the app knows those are the client's in-person days, with a specific time for each day. You can also add one-off sessions" },
      { area: "Admin", text: "NEW: Schedule-first week building — when you build a client's week, their scheduled in-person days are shown so you can attach the workout to the session. Creating a week no longer auto-creates sessions; the schedule drives it" },
      { area: "Admin", text: "NEW: Unified payments — programming payments and session payments now log in one place, so a client's full payment history is together. Your dashboard's outstanding and collected totals now include session balances too" },
      { area: "Admin", text: "NEW: Upcoming Sessions widget — the coach dashboard now shows your in-person sessions for the next 7 days at a glance" },
      { area: "Client", text: "NEW: Cancel or reschedule requests — clients with in-person sessions can request to cancel or reschedule a session from their side. You get notified and confirm it; the session doesn't change until you approve, so you stay in control" },
      { area: "All", text: "NEW: Health Assessment — new clients are prompted to complete a health screening (medical conditions, medication, injuries, lifestyle, and goals) with a privacy consent step. Coaches get a read-only Assessment tab on each client that highlights any health flags to review. Clients can update it anytime, and coaches can ask a client to review it — for example when starting a new plan. The pregnancy question is only shown to female clients" },
    ],
  },
  {
    date: "August 24, 2026",
    items: [
      { area: "Marketing", text: "Reworked: The First Mile Coach marketing page has been completely rewritten. Removed all pricing — the message is now 'free during beta, low-cost after'. The page is aimed at new coaches AND side coaches who have a few clients but can't justify expensive platforms" },
      { area: "Marketing", text: "New headline: 'A few clients shouldn't cost a fortune to manage' — more inclusive of coaches who aren't brand new but are coaching on the side" },
      { area: "Marketing", text: "Added: 'What's a beta user?' section that explains in plain language what signing up for beta means" },
      { area: "Marketing", text: "Updated: Now directly names competitors (TrueCoach, TrainHeroic, My PT Hub) and positions First Mile Coach as 'the introduction, not the destination' — when coaches outgrow us, that's a win" },
      { area: "Marketing", text: "Reworked: FAQ page completely updated — removed all pricing questions, updated all answers to match the new messaging, added new questions about beta safety and what happens after" },
      { area: "Marketing", text: "Fixed: Coach Login and Client Login buttons now stay on the same line in the header on desktop" },
      { area: "Marketing", text: "Removed: Currency/region toggle is gone from the marketing pages (no pricing to localize anymore)" },
    ],
  },
  {
    date: "August 23, 2026",
    items: [
      { area: "Client", text: "Fixed: Run distance (miles/km) was sometimes not showing on training cards — the programmed distance now displays reliably on the card, collapsed day summary, and weekly total" },
      { area: "Admin", text: "Fixed: Same distance display fix on the admin Training & Logs view — workout miles now show correctly in all views including drafts and collapsed day headers" },
      { area: "Admin", text: "Fixed: Editing Strength, HIIT, or Stretching workouts in Training & Logs now saves properly — exercise details, demo video links, and structure changes were not being saved when you clicked 'Save Changes'. This also means demo videos you add to exercises now persist and show on the client side" },
      { area: "Admin", text: "Improved: Day totals now properly convert mixed units — if you program some runs in km and some in miles for the same client, the collapsed day summary correctly converts everything to the client's preferred unit" },
      { area: "Admin", text: "Improved: Runs with time-based structures (e.g. '30 min easy') can now be saved without a distance value. The card will show the time structure clearly without a misleading '0 mi' display" },
      { area: "Admin", text: "Fixed: Coach Guide was showing a blank page on mobile in portrait mode. It now displays properly without needing to rotate your phone" },
      { area: "Admin", text: "NEW: Dashboard button on mobile — you can now tap 'Dashboard' from the client list screen to see your stats, drafts to publish, and payment overview without switching to landscape. Tap 'Back to Clients' to return" },
      { area: "Admin", text: "Fixed: Scrolling issue on mobile — when viewing a client's Training & Logs, Create Week, or other tabs, scrolling back up was triggering a page refresh instead of scrolling. This is now fixed so you can scroll freely in both directions" },
      { area: "Admin", text: "Behind the scenes: Session Management foundation is now in place — database tables and API routes for tracking in-person sessions, session packages, and recurring schedules. The coach-facing UI is coming next!" },
    ],
  },
  {
    date: "August 20, 2026",
    items: [
      { area: "Admin", text: "Improved: Templates now have the full structured builders for ALL workout types — Strength, HIIT/CrossFit, Stretching/Mobility, and Swimming now show the same subtype dropdowns and exercise builders in templates as they do in Create Week. Previously these types only had a plain text box in templates" },
      { area: "Marketing", text: "Improved: Contact form messages from the marketing page and 'Question' submissions from the in-app feedback button now go to the Super Admin Inbox instead of Feedback & Bugs. This means you can reply to them directly as email conversations. Bugs and feature feedback still go to Feedback & Bugs as before" },
      { area: "Marketing", text: "Fixed: The FAQ link in the sticky header and the 'Frequently Asked Questions' button below the features section were sending visitors to the login page instead of the FAQ page. Now they correctly go to the FAQ page without requiring a login" },
    ],
  },
  {
    date: "August 19, 2026",
    items: [
      { area: "Admin", text: "NEW: Coach Guide — a comprehensive getting started guide is now available from the Coach Admin menu. Covers everything: adding clients, building training weeks, structured workouts, drafts, templates, AI assistant, messaging, stats, exercise library, payments, notifications, and best practices. Includes step-by-step instructions and pro tips" },
      { area: "Client", text: "Improved: Help Center now supports dark and light mode — it follows your theme preference just like the rest of the app" },
      { area: "Client", text: "Improved: Help Center updated with new articles covering workout rescheduling, structured workout breakdowns, dark/light mode toggle, profile photos, cycle tracking, and installing the app on your phone" },
      { area: "Client", text: "Improved: Help Center now uses 'your coach' instead of a specific name, so it works correctly for all coaching organizations" },
    ],
  },
  {
    date: "August 17, 2026",
    items: [
      { area: "Marketing", text: "Fixed: The logo on the First Mile Coach home page was pushing up into the header bar. Added more spacing so the logo sits comfortably below the top banner" },
      { area: "Admin", text: "NEW: Default Exercise Library — every new coach now gets a curated library of 63 exercises pre-loaded when their account is activated. Covers Stretching/Mobility, Strength, HIIT, and Cross Training with sensible default sets, reps, rest times, and form notes. Coaches can add their own demo video links and create additional exercises on top" },
      { area: "Marketing", text: "NEW: Super Admin Exercise Library — a new 'Exercise Library' tab on the super admin page lets you manage the master exercise list. Add, edit, or remove exercises and the change pushes to all coaches automatically. If a coach has customized an exercise, their version is left untouched" },
      { area: "Admin", text: "NEW: Exercise Category Tags — each exercise is now tagged with one or more categories (Stretching/Mobility, Strength, HIIT, Cross Training). When programming a workout, the exercise autocomplete dropdown now shows immediately on focus and only suggests exercises relevant to the workout type you're building" },
    ],
  },
  {
    date: "August 9, 2026",
    items: [
      { area: "Admin", text: "NEW: Menstrual Cycle Tracking Consent — for female clients, coaches can now enable a 'Track menstrual cycle' toggle on the client's Account tab. This sends a consent request to the client. The client will see a prompt on their dashboard asking if they'd like to opt in. If she opts in, the 'On period today' checkbox appears when logging workouts. If she declines, it stays hidden and the coach is never told her choice" },
      { area: "Client", text: "NEW: Cycle Tracking Consent — if your coach has requested cycle tracking, you'll see a one-time prompt explaining what it does and giving you full control to opt in or out. Your choice is private" },
      { area: "All", text: "Privacy: Period data is now fully consent-gated. The 'On Period' badge only shows to coaches if the client explicitly opted in. The AI coach assistant also respects this — no cycle data is used for training suggestions unless the client has consented" },
      { area: "Admin", text: "NEW: Workout Type Toggles — account owners can now turn workout types on or off for their entire organization from Account Preferences. Go to 'Workout Types' to toggle Walk, Cycling, Cross Training, or Stretching. When a type is off, it disappears from all dropdown menus for all coaches and clients. Existing workout data is never deleted — toggle it back on and everything reappears" },
      { area: "Admin", text: "Fixed: The 'Year' dropdown on the client details form was getting cut off on the right edge. The form now uses a smarter layout that gives the Birthday field more room on medium-sized screens" },
      { area: "Client", text: "Improved: The 'Add Your Own Workout' form now only shows workout types that your coach has enabled for your organization" },
    ],
  },
  {
    date: "August 8, 2026",
    items: [
      { area: "Admin", text: "NEW: Exercise Library — save your go-to exercises (with demo video links and default settings) so you can quickly reuse them when building workouts. Access it from the menu under 'Exercise Library'" },
      { area: "Admin", text: "NEW: Demo Video Links — when building a cross-training workout, each exercise now has a video icon button where you can paste a YouTube or Vimeo link to show clients proper form" },
      { area: "Admin", text: "NEW: Exercise Autocomplete — start typing an exercise name and suggestions from your library pop up. Selecting one auto-fills the video link and default settings (sets, reps, weight, rest)" },
      { area: "Client", text: "NEW: Watch Demo Videos — exercises that have a linked demo video now show a gold play button. Tap it to watch the video right on the platform without leaving the page (YouTube and Vimeo play directly; other links open in a new tab)" },
      { area: "All", text: "Video links carry through everywhere — templates, program templates, and week plans all preserve demo video links so you only need to set them once" },
    ],
  },
  {
    date: "August 3, 2026",
    items: [
      { area: "Client", text: "Fixed: The Feedback button was covering the Account menu on mobile — you couldn't tap your profile/avatar to access Account Preferences or Logout. The Feedback button has been moved to the bottom-left corner of the screen so it no longer blocks anything" },
    ],
  },
  {
    date: "July 28, 2026",
    items: [
      { area: "All", text: "Fixed: Light mode text visibility — sidebar client names, category labels, and plan text are now fully visible in light mode. Previously they were barely readable because the dark-theme text colors were being overridden" },
      { area: "All", text: "Improved: Light mode sticky headers on the client dashboard now correctly show as white/translucent instead of the old dark colors" },
      { area: "All", text: "Improved: Shadows in light mode are now softer and less harsh" },
    ],
  },
  {
    date: "July 27, 2026",
    items: [
      { area: "All", text: "NEW: Dark/Light mode toggle — you can now switch between dark and light mode from your Account settings (under 'Appearance'). Your preference saves and syncs across devices" },
      { area: "Admin", text: "Fixed: 'Drafts to Publish' on the coach dashboard now correctly shows ALL draft weeks across all clients. Previously showing 0 due to a loading timing issue — drafts are now fetched in parallel immediately after clients load" },
      { area: "Admin", text: "Improved: 'New Client' form on mobile — tapping '+ New Client' now opens a full-screen form that fills the entire screen with large, easy-to-tap inputs. Previously the form was hidden behind the client list on portrait mode" },
      { area: "Admin", text: "Improved: AI Week Planner on the Create Week page is now collapsed into a small clickable bar. Tap it to expand and see the AI Suggest button, notes field, and options. Saves screen space when you don't need AI" },
      { area: "Admin", text: "Improved: AI Coach Assistant floating panel now adapts to your screen width on mobile instead of being a fixed size" },
      { area: "Marketing", text: "Improved: First Mile Coach mobile landing page — Coach Login and Client Login are now shown as large, prominent buttons inside the banner on mobile" },
    ],
  },
  {
    date: "July 26, 2026",
    items: [
      { area: "All", text: "NEW: Feedback & Bug Report button — a floating 'Feedback' button now appears on every page (bottom-left) for all logged-in users. Click it to submit a bug report or feature suggestion. You can optionally attach a screenshot" },
      { area: "All", text: "NEW: When you submit feedback, you'll get a confirmation email thanking you. When the team reviews your submission and has an update, you'll get another email with details" },
      { area: "Marketing", text: "NEW: Feedback & Bugs page — in the admin menu you'll find a new 'Feedback & Bugs' section. See all submissions from coaches and clients across both Crystal Pistol and First Mile Coach, filter by status/type/platform/role" },
      { area: "Marketing", text: "NEW: Improvements Log — a dedicated view inside Feedback & Bugs that shows everything marked as 'Implemented', so you can track what's been fixed and improved over time" },
      { area: "Marketing", text: "NEW: When someone submits feedback or a bug, you (the admin) get an email notification with the full details and a link to the admin panel" },
      { area: "Marketing", text: "NEW: From the admin detail view, you can update the status, add internal notes, and send a message to the user about their submission — the message goes out as a branded email automatically" },
    ],
  },
  {
    date: "July 19, 2026",
    items: [
      { area: "Admin", text: "NEW: Program Templates — create multi-week structured training programs (e.g. Marathon 20-Week) with a week-by-week builder. Define mileage, workout types, and multiple workouts per day for each week of the program" },
      { area: "Admin", text: "NEW: Assign a program to a client in their Account tab — select from available programs and set a race date. Programs are optional, not every client needs one" },
      { area: "Admin", text: "NEW: Program banner on Create Week — when a client has an assigned program, you'll see their program name, race date, weeks remaining, and which program week auto-loads" },
      { area: "Admin", text: "NEW: Auto-populate from program — when creating a week for a program client, the form automatically fills with that week's workouts from the program. You can still edit everything before publishing" },
      { area: "Admin", text: "NEW: Templates now have the exact same workout builders as Create Week — when creating or editing a template, you get the full structured run builder (intervals, tempo, progression, etc.) and cross-training builder (exercises with sets/reps/weight)" },
      { area: "Admin", text: "Improved: Week template selector is now a searchable dropdown instead of a row of buttons — much easier to find templates when you have 20-30 of them. Templates are grouped by category with run/cross/rest counts shown" },
      { area: "Admin", text: "Improved: Day template selector is now also a searchable popup grouped by category — no more scrolling through a long flat list" },
      { area: "Admin", text: "Fixed: When saving a template, all structured workout data (interval blocks, warm-up/cool-down, cross-training exercises) is now properly saved and restored when loading the template" },
      { area: "Admin", text: "NEW: You can now add/remove multiple workouts per day when creating or editing week templates (previously only one workout per day)" },
      { area: "Admin", text: "Improved: After loading a template into the Create Week form, all fields including structured builders are fully editable — nothing is locked" },
    ],
  },
  {
    date: "July 16, 2026",
    items: [
      { area: "All", text: "Fixed: Strava sync catch-up (the background job that picks up missed workouts) was broken for matching — workouts would import but never auto-match to your programmed plan. Now works correctly for all clients" },
      { area: "Client", text: "NEW: If your Strava connection expires, you'll now see a clear orange banner on your dashboard telling you to reconnect in Settings — previously it just silently stopped syncing with no warning" },
      { area: "All", text: "Improved: Strava token errors are now logged clearly so we can tell exactly which client has a broken connection instead of silent failures" },
    ],
  },
  {
    date: "July 15, 2026",
    items: [
      { area: "All", text: "Fixed: All notification emails (plan published, messages, workout comments, Strava syncs, workout logs) now show the correct logo for your brand — Crystal Pistol clients see Crystal's logo, First Mile Coach clients see the First Mile logo" },
      { area: "All", text: "Fixed: Resend invite emails now use the correct branded template instead of a plain-text fallback" },
    ],
  },
  {
    date: "July 14, 2026",
    items: [
      { area: "Admin", text: "Fixed: Recovery interval in structured run builder now defaults to miles (or km) instead of always starting at meters — the toggle button to switch between miles and meters was already there, but it always started on meters before" },
    ],
  },
  {
    date: "July 13, 2026",
    items: [
      { area: "Admin", text: "Fixed: Dashboard stats (Active Clients, Drafts, Payments) now only count clients you can actually see — previously could show a higher number than what appeared in your sidebar" },
      { area: "Admin", text: "Fixed: When you're the only coach, all clients now appear in your sidebar even if they weren't formally assigned to you — no more 'ghost' clients that count in stats but don't show up" },
    ],
  },
  {
    date: "July 12, 2026",
    items: [
      { area: "Marketing", text: "Fixed: 'Activate Coach' on the super admin dashboard now correctly sends beta coaches to FirstMileCoach.com instead of Crystal's platform" },
      { area: "Admin", text: "Fixed: Coach invites sent from the First Mile Coach admin panel now correctly link to www.firstmilecoach.com" },
      { area: "All", text: "NEW: Custom invite emails — coaches get a First Mile Coach branded welcome email, clients get an email mentioning their coach by name with both logos" },
      { area: "All", text: "Fixed: Invite emails no longer show 'Pistol Performance Coaching' branding for First Mile Coach users" },
    ],
  },
  {
    date: "July 9, 2026",
    items: [
      { area: "Marketing", text: "NEW: First Mile Coach — the platform now supports multiple brands from the same app. firstmilecoach.com shows its own marketing page, login, and beta signup form while Crystal's site stays exactly the same" },
      { area: "Marketing", text: "NEW: Beta signup form on firstmilecoach.com — coaches can apply for the beta program and their info goes straight to the database" },
      { area: "Marketing", text: "NEW: Terms & Conditions page for First Mile Coach beta testers at firstmilecoach.com/terms" },
      { area: "Marketing", text: "NEW: Login page shows different branding depending on which domain you're on — orange/light theme for First Mile, dark theme for Crystal" },
      { area: "Marketing", text: "Database: Added organizations table, organization tracking for all users, and super-admin flag for Curtis" },
      { area: "Admin", text: "Fixed: Coaches with a 'Coach' role now automatically only see their own assigned clients — previously they could still see all clients if their access level wasn't manually changed" },
    ],
  },
  {
    date: "July 7, 2026",
    items: [
      { area: "Admin", text: "NEW: Coach roles — Account Coaches can invite, edit, and remove coaches. Regular Coaches can only manage clients and cannot access the Manage Coaches section" },
      { area: "Admin", text: "Fixed: Profile photos now show in the Drafts, Outstanding Payments, and Unread Messages dashboard cards — previously just showed the first initial letter" },
      { area: "Admin", text: "Fixed: Uploaded profile photos now show correctly for secondary and other coaches' clients in the sidebar — previously only Strava pics showed" },
      { area: "Admin", text: "Fixed: Coaches with 'Own Clients Only' access can now only see clients they are assigned to — previously they could still see all clients in the sidebar" },
      { area: "Client", text: "Coach's full name now shows in the dashboard header — previously only showed first name" },
      { area: "Admin", text: "Fixed: Deleting one draft week no longer affects other drafts — added confirmation dialog and improved reliability" },
      { area: "Client", text: "Banner notifications you dismiss now stay dismissed across all your devices — no more seeing the same banner again on a different phone/computer" },
      { area: "Admin", text: "NEW: Pace targets are now per-block — set different target paces for warm-up blocks, tempo blocks, intervals, etc. instead of one pace for the whole workout" },
      { area: "Client", text: "Target pace now shows inline with each workout block (e.g. '3 mi @ Tempo (7:30/mi)') instead of a separate line" },
      { area: "All", text: "Fixed: Pace conversion now handles ranges like '7:00-7:30/mi' — toggle between MI and KM works correctly for range paces" },
      { area: "All", text: "Fixed: Paces entered without a unit (just '7:00') now automatically get the correct '/mi' or '/km' label" },
      { area: "Admin", text: "Fixed: Toggling MI↔KM now also converts block-level paces — previously only converted the workout-level pace" },
      { area: "Admin", text: "Fixed: Editing a published run now shows the full Structured Run Builder — previously showed old-style Title/Description/Pace text boxes" },
    ],
  },
  {
    date: "July 6, 2026",
    items: [
      { area: "All", text: "NEW: Profile Photo Upload — coaches and clients can now upload a profile photo that appears everywhere in the app" },
      { area: "Client", text: "Your Account tab now shows a profile photo uploader — tap the circle to choose a photo, hover to change or remove it" },
      { area: "Admin", text: "Your Account Preferences now has a 'Your Profile Photo' section — this photo shows next to your messages in clients' dashboards" },
      { area: "Admin", text: "You can upload a photo for any client from their Account tab — hover over the avatar circle next to their details" },
      { area: "All", text: "Photo priority: uploaded photo shows first, then Strava profile picture (if connected), then the colored avatar placeholder" },
      { area: "Client", text: "Your profile photo now appears in the header (top-right) instead of just initials" },
      { area: "Admin", text: "Your profile photo now appears in the sidebar (bottom-left) instead of just initials" },
      { area: "Admin", text: "Client photos (uploaded or Strava) now show in the sidebar list and client header with the new priority system" },
      { area: "Client", text: "Coach's profile photo now shows in the Messages chat header instead of just the first initial" },
    ],
  },
  {
    date: "June 29, 2026",
    items: [
      { area: "Admin", text: "Fixed: Toggling distance units (KM↔MI) no longer causes rounding errors — e.g. 5km stays as 5km after switching to miles and back (previously showed 5.01)" },
      { area: "Admin", text: "NEW: Structured Cross-Training Builder — add exercises with name, reps/time/distance, weight (kg/lbs), sets (+/- buttons), and rest time. Drag to reorder. Replaces the old free-text description box." },
      { area: "Admin", text: "Fixed: 'Programmed Workouts' count no longer includes skipped workouts — only completed and partially completed workouts count toward the total" },
      { area: "All", text: "Fixed: Email notifications now only go to coaches assigned to a client — removed coaches no longer receive emails for clients they're not on" },
      { area: "All", text: "Fixed: When a coach comments on a workout, other assigned coaches also get notified (previously only the client received the email)" },
      { area: "Admin", text: "Fixed: Strava profile picture now shows correctly in the admin header when a client is selected" },
      { area: "Admin", text: "NEW: Purple dot indicator in the sidebar shows which clients have recent workout comments (last 14 days)" },
      { area: "Admin", text: "Fixed: Current week highlight (yellow border) now shows correctly in the date picker calendar" },
      { area: "Admin", text: "Fixed: AI planner no longer crashes when publishing weeks — structured run data from AI is now handled safely" },
      { area: "All", text: "Date format preference (MM/DD or DD/MM) now applies everywhere — plan dates, birthday, payment dates, and more" },
      { area: "Client", text: "Date format preference buttons now visually indicate which format is currently selected" },
    ],
  },
  {
    date: "June 28, 2026",
    items: [
      { area: "Admin", text: "NEW: Multi-Coach System — you can now add multiple coaches to a client" },
      { area: "Admin", text: "Coach badges appear next to the client name showing all assigned coaches (gold star = default coach)" },
      { area: "Admin", text: "Click the '+' button next to coach badges to add/remove coaches or change the default" },
      { area: "Admin", text: "When you create a new client, you're automatically assigned as their default coach" },
      { area: "Admin", text: "Each coach's account preferences (distance unit MI/KM, notification settings, etc.) are independent — your settings don't affect other coaches" },
      { area: "Admin", text: "When multiple coaches are assigned, messages in the chat now show which coach sent each one" },
      { area: "Client", text: "All references to 'Crystal' throughout the app now dynamically show the name of your assigned default coach" },
      { area: "Client", text: "Notification settings now reference your actual coach name (e.g. 'Messages from [Coach Name]')" },
      { area: "Client", text: "Workout comment threads show the actual coach name who commented" },
      { area: "All", text: "Emails (plan published, new message, workout comments, Strava sync) now reference the correct coach name" },
    ],
  },
  {
    date: "June 27, 2026",
    items: [
      { area: "Admin", text: "Fixed: Editing a workout's distance unit (MI/KM toggle) now saves correctly — previously it always reverted to MI even when you toggled to KM" },
      { area: "Client", text: "Fixed: If your coach changes a workout to KM, it now shows KM on your side too (was incorrectly showing MI)" },
      { area: "Admin", text: "Age field replaced with Birthday — the platform now automatically calculates and displays the client's current age" },
      { area: "Admin", text: "Removed Experience Level and Days/Week fields — these were rarely used and added clutter" },
      { area: "Admin", text: "Target Distance and Race Date moved to Plans & Payments — now tracked per plan so you can see what each plan was training toward" },
      { area: "Admin", text: "When creating or editing a plan, you can now set Target Distance (5K, 10K, Half, Marathon, Ultra) and Race Date" },
      { area: "Admin", text: "Training Profile section simplified — now shows Current MPW, Easy Pace, Goal Pace, and Injuries only" },
      { area: "Client", text: "NEW: 'Your Profile' section in Account tab — clients can now see their training info (age, mileage, paces, notes)" },
      { area: "Client", text: "Target Distance and Race Date now show under 'Your Plan' so clients know what they're training for" },
    ],
  },
  {
    date: "June 25, 2026",
    items: [
      { area: "Admin", text: "NEW: AI Coach Assistant — floating purple button (bottom-right) opens a panel where you can ask AI about your clients" },
      { area: "Admin", text: "Pre-built quick actions: Weekly summary, Immediate action items, Clients who may be struggling" },
      { area: "Admin", text: "Select a specific client to get: Progress summary, What to focus on this week, Plan vs performance" },
      { area: "Admin", text: "Choose data depth (Light/Standard/Deep) to control how much history the AI analyzes — helps keep costs low" },
      { area: "Admin", text: "Free-form 'Ask anything' input for custom questions about any client" },
      { area: "Admin", text: "Thumbs up/down on AI responses — the AI learns your preferred style over time" },
      { area: "Admin", text: "Drafts section now shows first 3 with 'Show all' button — no more long scrolling lists" },
      { area: "Admin", text: "Outstanding Payments section same — first 3 shown, expand to see all" },
      { area: "Client", text: "New Help Center (? icon in header) — searchable guide covering all app features" },
      { area: "Client", text: "Strava auto-synced workouts now show an orange reminder banner to add RPE & Sleep" },
      { area: "Client", text: "Strava sync email updated — tells you the workout auto-matched and asks you to log RPE & Sleep" },
    ],
  },
  {
    date: "June 24, 2026",
    items: [
      { area: "Client", text: "Strava activities now auto-match to your programmed workout when it's an obvious fit (same day, same type, similar distance) — no more manual confirmation needed" },
      { area: "Client", text: "Auto-matched Strava workouts show the orange Strava badge and your miles/pace/duration/HR automatically on the programmed card" },
      { area: "Client", text: "No more 'Extra' workout appearing when Strava clearly matches your plan — only shows as Extra when the match isn't clear" },
      { area: "Admin", text: "You get notified immediately when a client's Strava auto-matches to their programmed workout" },
      { area: "All", text: "Fixed duplicate showing on dashboard — matched Strava workouts no longer appear as both 'completed programmed' AND a separate 'Extra' entry" },
      { area: "Client", text: "You can now edit your workout log after submitting — tap the Edit button on any completed workout to fix mistakes (wrong miles, RPE, notes, etc.)" },
      { area: "All", text: "Strava activities with 0 miles (accidental watch start/stop) no longer get matched to your programmed workout" },
    ],
  },
  {
    date: "June 23, 2026",
    items: [
      { area: "Admin", text: "NEW: AI Week Planner (Beta) — on the Create Week tab, click 'AI Suggest Week' to get AI-generated training suggestions based on client history, metrics, goals, and feedback" },
      { area: "Admin", text: "AI analyzes the client's past 6 weeks of workouts, completion rates, RPE, energy, sleep, stress, recovery, comments, Strava data, and more" },
      { area: "Admin", text: "You can type custom notes/instructions for the AI before generating (e.g. 'keep it light this week' or 'focus on speed, race in 3 weeks')" },
      { area: "Admin", text: "AI fills in all form fields — you can edit anything before saving. It's a starting point, not a final answer" },
      { area: "Admin", text: "AI Reasoning box shows why it chose the plan (only visible to you, not the client)" },
      { area: "Admin", text: "New client training profile fields: Age, Experience Level, Current MPW, Days/Week, Target Distance, Race Date, Easy Pace, Goal Pace, Injuries" },
      { area: "Admin", text: "Training profile fields are available in both Create Client and Account tab (Edit) — all optional" },
      { area: "Admin", text: "Week date picker now shows colored dots: green = published, yellow = draft, no dot = empty" },
      { area: "Admin", text: "After publishing a week, the Training & Logs tab now automatically navigates to that week instead of showing 'No plan'" },
      { area: "Admin", text: "'Current Week' badge moved inline with the date navigation — no longer takes up its own row" },
    ],
  },
  {
    date: "June 22, 2026",
    items: [
      { area: "All", text: "Workout cards redesigned — cleaner layout with compact metric pills (RPE, Miles, Pace, Duration, HR, Sleep) all in one line" },
      { area: "All", text: "Consistent source badges on every workout: 'Programmed' (purple), 'Your Workout/Client' (cyan), 'Extra' (yellow for Strava standalone)" },
      { area: "All", text: "Strava-synced workouts now show the orange Strava logo + activity name (e.g. 'Morning Trail Run') as a badge" },
      { area: "All", text: "Removed redundant 'Synced from Strava' and 'Kept as extra from Strava' text — the badge handles it now" },
      { area: "All", text: "Removed green 'Completed' badge — the green checkmark circle is enough" },
      { area: "All", text: "Distance display improved — actual (green) and target (gray) shown side by side, not stacked" },
      { area: "All", text: "Comments now available on all workout types — client-created and Strava extras, not just programmed workouts" },
      { area: "Admin", text: "Admin side now matches client side — same badges, same metrics layout, same distance display" },
      { area: "Admin", text: "Fixed week templates showing 'Run' for every day — now shows the correct workout type for each day" },
      { area: "Admin", text: "Week and day templates now have an Edit button — edit name, category, workouts right on the card" },
      { area: "Admin", text: "Create templates directly from the Templates view (+ Create Week Template, + Create Day Template)" },
      { area: "Admin", text: "Templates sorted alphabetically by name" },
      { area: "Admin", text: "Template summary now correctly counts runs, cross training, walks, and rest days" },
      { area: "Admin", text: "Editing a draft now scrolls smoothly to the edit form instead of jumping to the top" },
    ],
  },
  {
    date: "June 21, 2026",
    items: [
      { area: "Client", text: "New notification toggles: Strava Activity Synced + Workout Comments (on by default, can turn off)" },
      { area: "Admin", text: "You can now see all Strava data on client workouts: activity name, miles, pace, duration, heart rate" },
      { area: "Admin", text: "Client-created and Strava workouts show completed status with green badge" },
      { area: "Admin", text: "Heart rate (avg + max) now shows on programmed workout logs too" },
      { area: "Admin", text: "Strava workouts have orange border, client-created have cyan border" },
      { area: "Client", text: "Header now sticks to the top when scrolling — always accessible" },
      { area: "Client", text: "Bell icon in header shows new updates with a red dot badge" },
      { area: "Client", text: "Click the bell to see what's new — only shows unread updates" },
      { area: "Client", text: "Click off dropdown to mark updates as read" },
      { area: "Client", text: "'View all updates' opens a full-screen history" },
      { area: "Client", text: "Logout is now an icon in the header (cleaner look)" },
      { area: "Client", text: "Strava imports now match to your own client-created workouts (not just your coach's programmed ones)" },
      { area: "Client", text: "Client-created workout matches show the same dotted-line visual as programmed workout matches" },
      { area: "Client", text: "Done button hides when Strava has a pending match for your workout — reappears if you reject the match" },
      { area: "Client", text: "Heart rate data (avg + max) now shows on all Strava-imported workouts" },
      { area: "Admin", text: "Heart rate data visible on coach's side for Strava-synced workouts" },
      { area: "Client", text: "Strava 'Keep as extra workout' now actually saves — won't ask again after page reload" },
      { area: "Client", text: "Extra Strava workouts now count in 'Your Workouts' stats (completed + total)" },
      { area: "Client", text: "After matching a Strava import to your workout, miles/pace/duration/HR now show on the card" },
      { area: "Client", text: "Right-side number on workout card now shows actual miles (green) after completion, with programmed miles crossed out below" },
      { area: "Client", text: "MI/KM toggle on a workout now also converts logged data (actual miles, pace)" },
      { area: "Client", text: "MI/KM toggle added to client-created workouts and Strava imports with distance" },
      { area: "All", text: "Stats miles now correctly convert between MI/KM when workouts are programmed in different units" },
      { area: "Client", text: "RPE and Sleep sliders now stack vertically on mobile — full width, much easier to use on phones" },
      { area: "Client", text: "Email sent to client when Strava syncs a new activity — tells them match status and asks to log in" },
      { area: "All", text: "Strava webhook now registered and pushing real-time activity updates" },
      { area: "All", text: "Strava activities imported before Crystal publishes a week now auto-link when the week goes live" },
      { area: "Admin", text: "Removed confusing 0/0 stat from the client sidebar" },
    ],
  },
  {
    date: "June 20, 2026",
    items: [
      { area: "All", text: "New logo now shows as the browser tab icon (favicon) — looks more professional" },
      { area: "All", text: "Apple devices and Android home screen bookmarks now use the new logo" },
      { area: "All", text: "Web app manifest added for better mobile experience when saving to home screen" },
      { area: "Client", text: "Strava imports now visually attach to the programmed workout they match — connected by a dotted line" },
      { area: "Client", text: "Unmatched Strava imports clearly show 'No Match Found' with dashed border styling" },
      { area: "Client", text: "No more guessing which workout is which — Strava imports appear right below the workout they belong to" },
      { area: "Client", text: "'I Did This' and 'I Skipped This' buttons hide when a Strava match is pending" },
      { area: "All", text: "Strava reconnection now works after revoking access in Strava settings" },
      { area: "All", text: "Stats miles/KM now only counts Run + Walk activities (not cycling, cross training, etc.)" },
      { area: "Client", text: "Strava match confirmation now requires RPE, Sleep, and Notes before completing" },
      { area: "All", text: "Coaches get emailed when a client completes a workout via Strava or manually" },
    ],
  },
  {
    date: "June 18, 2026",
    items: [
      { area: "All", text: "Text is now brighter and easier to read across the whole app" },
      { area: "All", text: "Keyboard users now see visible focus rings when tabbing through inputs" },
      { area: "All", text: "Stats section now adjusts nicely on smaller screens (mobile-friendly)" },
      { area: "All", text: "Screen reader support improved throughout the app" },
      { area: "Client", text: "Your added workouts now save when you mark them Done (persists after logout)" },
      { area: "Admin", text: "Fixed: Coaches can no longer accidentally edit workouts that clients have already completed" },
      { area: "Admin", text: "Drafts are now sorted by date (earliest first) then by client name" },
      { area: "Admin", text: "Editing published workouts now saves correctly" },
      { area: "All", text: "Distance preference (Miles/KM) and default week view now save properly" },
    ],
  },
  {
    date: "June 16, 2026",
    items: [
      { area: "All", text: "Day blocks are now collapsible — click any day to expand/collapse it" },
      { area: "All", text: "Expand All / Collapse All buttons at the top of the week view" },
      { area: "All", text: "Default Week View preference in Account Preferences (choose Expanded or Collapsed)" },
      { area: "All", text: "Each day header now shows the full date (e.g., 16 June 2026)" },
      { area: "All", text: "Rest days no longer count in the workout total on collapsed headers" },
      { area: "All", text: "'Go to current week' arrow now points in the right direction depending on past/future" },
      { area: "Client", text: "Client-added workouts no longer auto-complete — they show as planned until you mark them Done" },
      { area: "Client", text: "'Client Added' tag renamed to 'Your Added Workout'" },
      { area: "Client", text: "Stats: 'Workouts Marked' renamed to 'Programmed Workouts'" },
      { area: "Client", text: "Stats: new 'Your Workouts' column shows completed/total of your own added workouts" },
      { area: "Admin", text: "You can now add workouts to a day when editing a published week" },
      { area: "Admin", text: "Stats: 'Workouts Marked' renamed to 'Programmed Workouts'" },
      { area: "Admin", text: "Stats: new 'Client Workouts' column shows how many the client added" },
      { area: "Admin", text: "Dashboard now shows Drafts Ready to Publish immediately on first login" },
      { area: "Admin", text: "Duplicate weeks can no longer be created (database constraint added)" },
      { area: "Marketing", text: "Added Tracie B.'s client story to the homepage" },
    ],
  },
  {
    date: "June 15, 2026",
    items: [
      { area: "Client", text: "Clients can now add their own workouts (runs, walks, cross training, strength, etc.) under each day" },
      { area: "Client", text: "Client-added workouts show with a cyan 'Your Added Workout' badge" },
      { area: "Client", text: "Run/walk client workouts count toward weekly total miles/km" },
      { area: "Client", text: "Rest days simplified — just an optional comment button (no completion needed)" },
      { area: "Client", text: "Workout log simplified: RPE + Sleep at top, then Miles, Pace, Stress, Notes" },
      { area: "Client", text: "Your coach can comment on completed workouts — you'll see it and can reply" },
      { area: "Client", text: "Comments show at the bottom of each workout card as a threaded conversation" },
      { area: "Client", text: "Email notification sent when your coach comments on a workout" },
      { area: "Admin", text: "You can see client-added workouts grouped with the same day's programmed workout" },
      { area: "Admin", text: "You can comment on any completed workout — client gets an email notification" },
      { area: "Admin", text: "MI/KM toggle in edit mode now works per-workout" },
      { area: "Admin", text: "Distance unit is now saved per workout — you can mix MI and KM in the same week" },
      { area: "Admin", text: "You can navigate forward to all programmed weeks (not limited to one week out)" },
      { area: "Admin", text: "Gaps between published weeks show 'No published plan for this week'" },
    ],
  },
  {
    date: "June 14, 2026",
    items: [
      { area: "Admin", text: "Distance unit preference added — switch between Miles and Kilometers in Account Preferences" },
      { area: "Client", text: "Distance unit preference added — set default to Miles or KM in Account Preferences" },
      { area: "Client", text: "Per-workout toggle lets you quickly switch between miles and km on any workout" },
      { area: "Admin", text: "Added Progressive and Trail as new run types" },
      { area: "Marketing", text: "Crystal and Curtis can now both see all client messages" },
      { area: "Admin", text: "Workout completion, skip, and partial emails now send correctly" },
      { area: "Client", text: "Your name now shows at the top of the dashboard" },
      { area: "Marketing", text: "Vercel Analytics added to track website visitors" },
    ],
  },
  {
    date: "June 13, 2026",
    items: [
      { area: "Admin", text: "New workout types: Walk (Power/Recovery), Cycling, Stretching (Stretching/Foam Roll/Yoga)" },
      { area: "Admin", text: "Notification emails now send when clients complete, skip, or partially complete workouts" },
      { area: "Admin", text: "Invite status now correctly shows 'pending' until a client actually signs in" },
      { area: "Admin", text: "Create Client form simplified — only Name, Email, Gender" },
      { area: "Client", text: "Period tracking only shows for female clients" },
      { area: "Client", text: "Notification preferences added to Account tab" },
      { area: "Marketing", text: "Added Karlee H. testimonial to the homepage" },
    ],
  },
  {
    date: "June 12, 2026",
    items: [
      { area: "Admin", text: "Training Templates system — save and reuse entire weeks or individual days" },
      { area: "Admin", text: "Multiple workouts per day — '+ Add another workout' now works" },
      { area: "Admin", text: "Week date validation shows immediately when selecting a week" },
      { area: "Client", text: "Messages auto-scroll to newest message" },
      { area: "Client", text: "Unread message badge fixed — only marks read when Messages tab is opened" },
    ],
  },
  {
    date: "June 11, 2026",
    items: [
      { area: "Admin", text: "Edit Week 'Save Changes' button now actually saves workout edits" },
      { area: "Admin", text: "Payment history now persists in the database" },
      { area: "All", text: "Password reset flow fixed — now redirects to correct page" },
      { area: "All", text: "Invite flow deployed for new clients" },
    ],
  },
];

export default function Changelog({ viewerRole }: { viewerRole?: "super_admin" | "coach" } = {}) {
  const [expandedDate, setExpandedDate] = useState<string | null>(updates[0]?.date || null);
  const [dynamicEntries, setDynamicEntries] = useState<{ date: string; area: string; text: string; source: string }[]>([]);

  // Fetch dynamic changelog entries from the API
  useEffect(() => {
    const fetchDynamic = async () => {
      try {
        const res = await fetch('/api/changelog');
        if (res.ok) {
          const data = await res.json();
          setDynamicEntries(data);
        }
      } catch (err) {
        console.error('Failed to fetch dynamic changelog:', err);
      }
    };
    fetchDynamic();
  }, []);

  // Mark changelog as seen in localStorage
  useEffect(() => {
    localStorage.setItem("changelog_last_seen", CHANGELOG_LAST_UPDATED);
  }, []);

  // Merge dynamic entries into the static updates grouped by date
  const mergedUpdates = (() => {
    // Start with a copy of static updates (these are all "manual" source)
    const merged = updates.map(u => ({ date: u.date, items: u.items.map(item => ({ ...item, source: 'manual' as string })) }));

    // Group dynamic entries by date and merge
    for (const entry of dynamicEntries) {
      const existing = merged.find(u => u.date === entry.date);
      if (existing) {
        // Avoid duplicates (by text)
        if (!existing.items.some(item => item.text === entry.text)) {
          existing.items.unshift({ area: entry.area, text: entry.text, source: entry.source || 'manual' });
        }
      } else {
        // New date group — insert at the top (newest first)
        merged.unshift({ date: entry.date, items: [{ area: entry.area, text: entry.text, source: entry.source || 'manual' }] });
      }
    }

    // Deduplicate dates (in case multiple dynamic entries created same date group)
    const seen = new Set<string>();
    const deduped = merged.filter(u => {
      if (seen.has(u.date)) return false;
      seen.add(u.date);
      return true;
    });

    // Filter by viewer role
    // Super admin sees everything, coaches see Admin + Client + All (no Marketing)
    if (viewerRole === 'coach') {
      const allowedAreas = ['Admin', 'Client', 'All'];
      return deduped
        .map(u => ({ ...u, items: u.items.filter(item => allowedAreas.includes(item.area)) }))
        .filter(u => u.items.length > 0);
    }

    return deduped;
  })();

  const getAreaBadge = (area: string) => {
    switch (area) {
      case "Admin": return "bg-accent/20 text-accent";
      case "Client": return "bg-blue-500/20 text-blue-400";
      case "Marketing": return "bg-gold/20 text-gold";
      case "All": return "bg-green-500/20 text-green-400";
      default: return "bg-gray-500/20 text-gray-400";
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-heading text-2xl uppercase text-white">What&apos;s New</h2>
        <span className="text-gray-500 text-xs">Last updated: {new Date(CHANGELOG_LAST_UPDATED).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
      </div>
      <p className="text-gray-400 text-sm">Updates and improvements to the platform.</p>

      <div className="space-y-3">
        {mergedUpdates.map((update, updateIdx) => (
          <div key={updateIdx} className="bg-secondary/50 border border-white/10 rounded-xl overflow-hidden">
            <button
              onClick={() => setExpandedDate(expandedDate === update.date ? null : update.date)}
              className="w-full text-left px-5 py-4 flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <span className="text-white font-heading text-sm uppercase">{update.date}</span>
                <span className="text-gray-500 text-xs">{update.items.length} updates</span>
              </div>
              <svg className={`w-4 h-4 text-gray-400 transition-transform ${expandedDate === update.date ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
            </button>
            {expandedDate === update.date && (
              <div className="px-5 pb-4 space-y-2">
                {update.items.map((item, i) => (
                  <div key={i} className="flex items-start gap-3 py-1.5">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full flex-shrink-0 mt-0.5 w-16 text-center ${getAreaBadge(item.area)}`}>{item.area}</span>
                    <p className="text-gray-300 text-sm flex-1">{item.text}</p>
                    {(item as any).source === 'feedback' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 flex-shrink-0 mt-0.5">From Feedback</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

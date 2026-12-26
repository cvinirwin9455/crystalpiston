"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import AccountTab from "./AccountTab";
import ApplicationsTab from "./ApplicationsTab";
import PackagesManager from "./PackagesManager";
import StripeConnectCard from "./StripeConnectCard";
import CurrencyCard from "./CurrencyCard";
import { useOrgCurrency } from "@/lib/use-org-currency";
import { resolveWeekRangeNearPlan, weekStartNearest } from "@/lib/week-label";
import SessionsTab from "./SessionsTab";
import AssessmentTab from "./AssessmentTab";
import BiometricSetup from "@/components/BiometricSetup";
import AccountSwitcher from "@/components/AccountSwitcher";
import Changelog from "./Changelog";
import StructuredRunBuilder, { calculateTotalDistance, formatStructureForDisplay, getPaceRangeFromStructure } from "./StructuredRunBuilder";
import type { WorkoutStructure, WorkBlock } from "./StructuredRunBuilder";
import StructuredCrossTrainingBuilder, { formatCrossTrainingForDisplay } from "./StructuredCrossTrainingBuilder";
import AvatarUpload from "@/components/AvatarUpload";
import { DragDropProvider, DroppableDay, DragHandle, Toast } from "@/components/WorkoutDragDrop";
import ClientStatsTab from "./ClientStatsTab";
import ExerciseLibraryTab from "./ExerciseLibraryTab";
import CoachGuide from "./CoachGuide";
import type { CrossTrainingStructure, ExerciseLibraryItem } from "./StructuredCrossTrainingBuilder";
import { useTheme } from "@/components/ThemeProvider";

type WorkoutLog = { rpe: string; stress: string; notes: string; energy: string; motivation: string; sleep: string; strength: string; recovery: string; mood: string; hunger: string; actualMiles?: string; actualPace?: string; onPeriod?: string; duration?: string; avgHeartrate?: number | null; maxHeartrate?: number | null; };
type WorkoutDay = { id: string; day: string; date: string; type: "run" | "cross" | "rest" | "walk" | "cycling" | "stretching" | "strength" | "hiit" | "swimming"; trainingType: string; title: string; miles: number | null; distanceUnit?: "mi" | "km"; description: string; paceTarget?: string; location?: string; coachNotes?: string; completed: boolean; stravaSynced?: boolean; stravaActivityName?: string | null; log?: WorkoutLog; };
type ClientWorkout = { id: string; day: string; type: string; trainingType: string | null; miles: number | null; notes: string | null; createdAt: string; isClientAdded: true; source?: string; duration?: string | null; averagePace?: string | null; activityName?: string | null; avgHeartrate?: number | null; maxHeartrate?: number | null; completed?: boolean; completedNotes?: string | null; };
type WeekData = { weekId: string; label: string; dateRange: string; focus: string; coachMessage: string; status: "published" | "draft"; workouts: WorkoutDay[]; clientWorkouts: ClientWorkout[]; };
// Editable Create-Week form shapes. Kept permissive (fields optional / index signature)
// because workouts carry optional structure data and are built from several sources.
type WeekPlanWorkout = { type: string; trainingType: string; title: string; miles: string; description: string; paceTarget: string; location: string; coachNotes: string; distanceUnit?: "mi" | "km"; structure?: any; crossTrainingStructure?: any; [key: string]: any };
type WeekPlanDay = { day: string; sessionType: "remote" | "in_person"; sessionConflict: boolean; workouts: WeekPlanWorkout[] };
// ---- Create Week autosave (this browser only) -------------------------------------
// While a coach builds a week, a copy of the form is kept in localStorage, per coach
// AND per client, so closing the tab / refreshing / navigating away doesn't lose it.
type WeekPlanForm = { dateRange: string; focus: string; coachMessage: string; days: WeekPlanDay[] };
type WeekAutosave = { v: 1; savedAt: string; editingDraftId: string | null; weekPlan: WeekPlanForm };
const WEEK_AUTOSAVE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // forget copies older than 14 days
const weekAutosaveKey = (coachId: string, clientUserId: string) => `fm_weekplan_autosave_v1:${coachId}:${clientUserId}`;

// A blank Create Week form (used when switching clients).
const blankWeekPlan = (unit: "mi" | "km"): WeekPlanForm => ({
  dateRange: "", focus: "", coachMessage: "",
  days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day) => ({
    day, sessionType: "remote" as const, sessionConflict: false,
    workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: unit }],
  })),
});

// Has the coach actually entered anything? (Picking a date alone, or a form of only
// rest days, isn't worth saving or offering to restore.)
function weekPlanHasContent(wp: { focus: string; coachMessage: string; days: WeekPlanDay[] }): boolean {
  if ((wp.focus || "").trim() || (wp.coachMessage || "").trim()) return true;
  return wp.days.some((d) => d.workouts.some((w) =>
    (w.type && w.type !== "rest") ||
    String(w.title || "").trim() || String(w.description || "").trim() || String(w.miles || "").trim() ||
    String(w.paceTarget || "").trim() || String(w.coachNotes || "").trim() || String(w.location || "").trim()
  ));
}

// Read + validate a saved copy; anything malformed, empty or stale is discarded.
function readWeekAutosave(key: string): WeekAutosave | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeekAutosave;
    const fresh = parsed && parsed.v === 1 && Date.now() - new Date(parsed.savedAt).getTime() < WEEK_AUTOSAVE_MAX_AGE_MS;
    const valid = fresh && parsed.weekPlan && Array.isArray(parsed.weekPlan.days) && parsed.weekPlan.days.length === 7 && weekPlanHasContent(parsed.weekPlan);
    if (!valid) { window.localStorage.removeItem(key); return null; }
    return parsed;
  } catch {
    return null;
  }
}

// Monday (local midnight) of a week label like "Nov 16 - Nov 22". Labels carry no year,
// so use this year, rolling forward if that lands > ~6 months in the past.
function mondayFromWeekLabel(label: string): Date | null {
  const startStr = (label || "").split(" - ")[0]?.trim();
  // Strict "Mon D" shape: JavaScript's date parser quietly accepts junk like "garbage, 2026".
  if (!startStr || !/^[A-Za-z]{3,9}\.? \d{1,2}$/.test(startStr)) return null;
  const now = new Date();
  let d = new Date(`${startStr}, ${now.getFullYear()}`);
  if (isNaN(d.getTime())) return null;
  if (d.getTime() < now.getTime() - 180 * 24 * 60 * 60 * 1000) d = new Date(`${startStr}, ${now.getFullYear() + 1}`);
  d.setHours(0, 0, 0, 0);
  return d;
}

type CoachMessage = { id: string; date: string; from: string; message: string; };
type CoachAssignment = { coachId: string; coachName: string; isDefault: boolean; };
type Client = { id: string; clientId: string | null; name: string; email: string; gender: "female" | "male"; goal: string; hasActivePlan?: boolean; startDate: string; planDuration: string; owed: number; paid: number; status: "active" | "archived"; inviteStatus: "accepted" | "pending" | "expired"; stravaProfileUrl?: string | null; stravaConnected?: boolean; avatarUrl?: string | null; weeks: WeekData[]; messages: CoachMessage[]; birthday?: string | null; cycleTrackingConsented?: boolean | null; coaches: CoachAssignment[]; };

export default function AdminPage() {
  const { fmt: fmtMoney, fmtAuto: fmtMoneyAuto } = useOrgCurrency();
  const { theme: adminTheme, setTheme: adminSetTheme } = useTheme();

  // Restore state from URL params on initial load
  const getInitialParams = () => {
    if (typeof window === 'undefined') return { client: null, tab: 'plan' };
    const params = new URLSearchParams(window.location.search);
    return {
      client: params.get('client') || null,
      tab: (params.get('tab') || 'plan') as "plan" | "create" | "messages" | "drafts" | "account" | "stats",
    };
  };
  const initialParams = getInitialParams();

  const [selectedClient, setSelectedClient] = useState<string | null>(initialParams.client);
  const [clientTab, setClientTab] = useState<"plan" | "create" | "messages" | "drafts" | "account" | "stats" | "sessions" | "assessment">(initialParams.tab);
  const [editingWeek, setEditingWeek] = useState(false);

  // Persist navigation state in URL (survives refresh)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedClient) {
      params.set('client', selectedClient);
      params.set('tab', clientTab);
    } else {
      params.delete('client');
      params.delete('tab');
    }
    const newUrl = params.toString() ? `${window.location.pathname}?${params.toString()}` : window.location.pathname;
    window.history.replaceState({}, '', newUrl);
  }, [selectedClient, clientTab]);
  const [editedWorkouts, setEditedWorkouts] = useState<Record<string, { type: string; trainingType: string; miles: string; title: string; description: string; paceTarget: string; location: string; coachNotes: string; day?: string }>>({});
  // Which workout's "move to another day" picker is open in Edit Week (null = none).
  const [movingWorkoutId, setMovingWorkoutId] = useState<string | null>(null);
  // Edit Week: workouts the coach has added but not saved yet (they live in the browser until
  // "Save Changes"), and existing workouts marked for removal (also applied on save).
  const [addedWorkouts, setAddedWorkouts] = useState<{ id: string; day: string }[]>([]);
  const [removedWorkoutIds, setRemovedWorkoutIds] = useState<string[]>([]);
  const [editDistanceUnits, setEditDistanceUnits] = useState<Record<string, "mi" | "km">>({});
  const [editCrossTrainingStructures, setEditCrossTrainingStructures] = useState<Record<string, CrossTrainingStructure>>({});
  const [editRunStructures, setEditRunStructures] = useState<Record<string, WorkoutStructure>>({});
  const [editedCoachMessage, setEditedCoachMessage] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [showMessageForm, setShowMessageForm] = useState(false);
  const [adminHeaderScrolled, setAdminHeaderScrolled] = useState(false);
  const [weeklyMessageExpanded, setWeeklyMessageExpanded] = useState(true);
  const mainContentRef = useRef<HTMLDivElement>(null);
  const [newMessage, setNewMessage] = useState("");
  const [messageIndex, setMessageIndex] = useState(0);
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [showNotificationSettings, setShowNotificationSettings] = useState(false);
  const [showTemplatesView, setShowTemplatesView] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const [showManageCoaches, setShowManageCoaches] = useState(false);
  const [showApplications, setShowApplications] = useState(false);
  const [showPackages, setShowPackages] = useState(false);
  const [pendingApplicationCount, setPendingApplicationCount] = useState(0);
  const [showExerciseLibrary, setShowExerciseLibrary] = useState(false);
  const [exerciseLibrary, setExerciseLibrary] = useState<ExerciseLibraryItem[]>([]);
  const [showNewUpdatesBadge, setShowNewUpdatesBadge] = useState(false);
  const [showAdminMenu, setShowAdminMenu] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [showAllPayments, setShowAllPayments] = useState(false);
  const [showMobileDashboard, setShowMobileDashboard] = useState(false);
  // Pending session requests (dashboard widget)
  const [pendingRequests, setPendingRequests] = useState<{ id: string; session_id: string; client_id: string; request_type: string; note: string | null; preferred_datetime: string | null; created_at: string; clientName?: string; sessionScheduledAt?: string | null }[]>([]);
  // Upcoming sessions next 7 days (dashboard widget)
  const [upcomingSessions, setUpcomingSessions] = useState<{ id: string; client_id: string; scheduled_at: string; duration_minutes: number; location: string | null; session_type: string | null; status: string; clientName?: string; clientAvatar?: string | null }[]>([]);
  const clientsRequestIdRef = useRef(0);
  const pendingRequestsRequestIdRef = useRef(0);
  const upcomingSessionsRequestIdRef = useRef(0);

  // AI Coach Assistant state
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResponse, setAiResponse] = useState<string | null>(null);
  const [aiPromptUsed, setAiPromptUsed] = useState("");
  const [aiSelectedClient, setAiSelectedClient] = useState<string>("all");
  const [aiDataDepth, setAiDataDepth] = useState<"light" | "standard" | "deep">("standard");
  const [aiCustomPrompt, setAiCustomPrompt] = useState("");
  const [aiFeedbackGiven, setAiFeedbackGiven] = useState<"up" | "down" | null>(null);
  const [aiProvider, setAiProvider] = useState<string | null>(null);
  const [aiQuickActionsExpanded, setAiQuickActionsExpanded] = useState(false);
  const [aiWeekPlannerExpanded, setAiWeekPlannerExpanded] = useState(false);

  // Check if there are new updates the admin hasn't seen
  useEffect(() => {
    const lastSeen = localStorage.getItem("changelog_last_seen");
    if (!lastSeen || lastSeen < "2026-08-31T12:00:00Z") {
      setShowNewUpdatesBadge(true);
    }
  }, []);

  // Detect super-admin impersonation mode before tenant-scoped requests run.
  const [isSuperAdminViewing, setIsSuperAdminViewing] = useState(false);
  const [superAdminTargetOrgId, setSuperAdminTargetOrgId] = useState<string | null>(null);
  const [superAdminTargetCoachId, setSuperAdminTargetCoachId] = useState<string | null>(null);
  const [superAdminScopeReady, setSuperAdminScopeReady] = useState(false);
  const [superAdminTargetCoachName, setSuperAdminTargetCoachName] = useState<string | null>(null);
  const [superAdminTargetCoachAvatar, setSuperAdminTargetCoachAvatar] = useState<string | null>(null);
  // Whether the VIEWED coach also has a linked client account (dual-role).
  // Drives whether "Switch to My Training" shows while viewing as that coach.
  const [superAdminTargetHasClientAccount, setSuperAdminTargetHasClientAccount] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('superadmin') === 'true') {
      setIsSuperAdminViewing(true);
      sessionStorage.setItem('superadmin_viewing', 'true');

      const targetOrg = params.get('org');
      const targetCoach = params.get('coach');
      if (targetOrg) {
        setSuperAdminTargetOrgId(targetOrg);
        sessionStorage.setItem('superadmin_target_org', targetOrg);
      } else {
        sessionStorage.removeItem('superadmin_target_org');
      }
      if (targetCoach) {
        setSuperAdminTargetCoachId(targetCoach);
        sessionStorage.setItem('superadmin_target_coach', targetCoach);
      } else {
        sessionStorage.removeItem('superadmin_target_coach');
      }

      // Clean the URL params without reload.
      const url = new URL(window.location.href);
      url.searchParams.delete('superadmin');
      url.searchParams.delete('org');
      url.searchParams.delete('coach');
      window.history.replaceState({}, '', url.toString());
    } else if (sessionStorage.getItem('superadmin_viewing') === 'true') {
      setIsSuperAdminViewing(true);
      const storedOrg = sessionStorage.getItem('superadmin_target_org');
      const storedCoach = sessionStorage.getItem('superadmin_target_coach');
      if (storedOrg) setSuperAdminTargetOrgId(storedOrg);
      if (storedCoach) setSuperAdminTargetCoachId(storedCoach);
    }
    setSuperAdminScopeReady(true);
  }, []);

  // Open a specific view directly from a URL link, e.g.:
  //   /admin?view=applications  (notification email link)
  //   /admin?view=account       (Stripe Connect callback → show "connected")
  useEffect(() => {
    const view = new URLSearchParams(window.location.search).get('view');
    if (view === 'applications') {
      setShowApplications(true);
    } else if (view === 'account') {
      setShowNotificationSettings(true);
    }
  }, []);

  // Fetch pending coach-application count for the sidebar badge (defensive: never throws)
  useEffect(() => {
    fetch('/api/coach-applications')
      .then(r => r.ok ? r.json() : { applications: [] })
      .then(d => setPendingApplicationCount((d.applications || []).filter((a: any) => a.status === 'pending').length))
      .catch(() => {});
  }, []);

  // Fetch target coach info when viewing as super admin
  useEffect(() => {
    if (!superAdminTargetOrgId) return;
    const fetchTargetCoach = async () => {
      try {
        const coachParam = superAdminTargetCoachId ? `&coachId=${encodeURIComponent(superAdminTargetCoachId)}` : '';
        const res = await fetch(`/api/super-admin?action=org-owner&orgId=${encodeURIComponent(superAdminTargetOrgId)}${coachParam}`);
        if (res.ok) {
          const data = await res.json();
          if (data.id) {
            setSuperAdminTargetCoachId(data.id);
            sessionStorage.setItem('superadmin_target_coach', data.id);
          }
          if (data.name) setSuperAdminTargetCoachName(data.name);
          if (data.avatarUrl) setSuperAdminTargetCoachAvatar(data.avatarUrl);
          // Fully replicate the coach's account: show THEIR name and photo
          // everywhere (only the red banner reveals a super admin is behind it).
          setLoggedInUser(data.name || data.email || '');
          setAdminAvatarUrl(data.avatarUrl || null);
          // Replicate the viewed coach's identity for id + role-gated UI, so
          // things like "Manage Coaches" visibility and the "You" tag reflect
          // the coach being viewed, not the super admin behind the scenes.
          if (data.id) setLoggedInUserId(data.id);
          if (data.coachLevel) setMyCoachLevel(data.coachLevel);
          // Only offer "Switch to My Training" if THIS coach is dual-role.
          setSuperAdminTargetHasClientAccount(!!data.hasClientAccount);
        }
      } catch {}
    };
    fetchTargetCoach();
  }, [superAdminTargetOrgId, superAdminTargetCoachId]);

  const [notifEmail, setNotifEmail] = useState("");
  const [notifEmailSaved, setNotifEmailSaved] = useState(false);
  const [notifications, setNotifications] = useState({
    workoutCompleted: "immediate",
    workoutSkipped: "immediate",
    workoutPartial: "immediate",
    clientMessage: "immediate",
    dailySummary: "off",
  });
  const [adminNotifLoaded, setAdminNotifLoaded] = useState(false);
  const [adminDistanceUnit, setAdminDistanceUnit] = useState<"mi" | "km">("mi");
  const [adminWeightUnit, setAdminWeightUnit] = useState<"kg" | "lbs">("kg");
  const [adminDateFormat, setAdminDateFormat] = useState<"MM/DD/YYYY" | "DD/MM/YYYY">("MM/DD/YYYY");
  const [adminExpandedDays, setAdminExpandedDays] = useState<Record<string, boolean>>({});
  const [adminDefaultExpanded, setAdminDefaultExpanded] = useState(true);

  // Session management settings
  const [adminDefaultSessionDuration, setAdminDefaultSessionDuration] = useState(60);
  const [adminDefaultSessionTime, setAdminDefaultSessionTime] = useState("09:00");
  const [adminDefaultSessionLocation, setAdminDefaultSessionLocation] = useState("");
  const [adminLowBalanceThreshold, setAdminLowBalanceThreshold] = useState(3);

  // Organization feature toggles
  const [orgFeatures, setOrgFeatures] = useState<{ run: boolean; walk: boolean; cycling: boolean; crossTraining: boolean; stretching: boolean; strength: boolean; hiit: boolean; swimming: boolean }>({ run: true, walk: true, cycling: true, crossTraining: true, stretching: true, strength: true, hiit: true, swimming: true });
  const [orgFeaturesLoaded, setOrgFeaturesLoaded] = useState(false);
  const [orgFeaturesSaving, setOrgFeaturesSaving] = useState(false);

  // Fetch organization feature toggles
  useEffect(() => {
    const fetchOrgFeatures = async () => {
      try {
        const res = await fetch('/api/org-features');
        if (res.ok) {
          const data = await res.json();
          setOrgFeatures(data);
        }
      } catch {}
      setOrgFeaturesLoaded(true);
    };
    fetchOrgFeatures();
  }, []);

  // Save organization feature toggles
  const saveOrgFeatures = async (updated: typeof orgFeatures) => {
    setOrgFeaturesSaving(true);
    try {
      await fetch('/api/org-features', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
    } catch {}
    setOrgFeaturesSaving(false);
  };

  // Toggle a specific org feature
  const toggleOrgFeature = (feature: keyof typeof orgFeatures) => {
    const updated = { ...orgFeatures, [feature]: !orgFeatures[feature] };
    setOrgFeatures(updated);
    saveOrgFeatures(updated);
  };

  // Generate filtered workout type options based on org features
  const workoutTypeOptions = (() => {
    const types: { value: string; label: string }[] = [];
    if (orgFeatures.crossTraining) types.push({ value: "cross", label: "Cross Training" });
    if (orgFeatures.cycling) types.push({ value: "cycling", label: "Cycling" });
    if (orgFeatures.hiit) types.push({ value: "hiit", label: "HIIT/CrossFit" });
    types.push({ value: "rest", label: "Rest" });
    if (orgFeatures.run) types.push({ value: "run", label: "Run" });
    if (orgFeatures.strength) types.push({ value: "strength", label: "Strength" });
    if (orgFeatures.stretching) types.push({ value: "stretching", label: "Stretching / Mobility" });
    if (orgFeatures.swimming) types.push({ value: "swimming", label: "Swimming" });
    if (orgFeatures.walk) types.push({ value: "walk", label: "Walk" });
    return types;
  })();

  // Fetch admin notification preferences
  useEffect(() => {
    const fetchAdminNotifPrefs = async () => {
      try {
        const res = await fetch('/api/notification-preferences');
        if (res.ok) {
          const data = await res.json();
          setNotifications({
            workoutCompleted: data.workoutCompleted || 'immediate',
            workoutSkipped: data.workoutSkipped || 'immediate',
            workoutPartial: data.workoutPartial || 'immediate',
            clientMessage: data.clientMessage || 'immediate',
            dailySummary: data.dailySummary || 'off',
          });
          setNotifEmail(data.notificationEmails || '');
          if (data.distanceUnit) setAdminDistanceUnit(data.distanceUnit);
          if (data.weightUnit) setAdminWeightUnit(data.weightUnit);
          if (data.dateFormat) setAdminDateFormat(data.dateFormat);
          if (data.defaultExpanded !== undefined) setAdminDefaultExpanded(data.defaultExpanded);
          if (data.defaultSessionDuration !== undefined) setAdminDefaultSessionDuration(data.defaultSessionDuration);
          if (data.defaultSessionTime) setAdminDefaultSessionTime(data.defaultSessionTime);
          if (data.defaultSessionLocation) setAdminDefaultSessionLocation(data.defaultSessionLocation);
          if (data.lowBalanceThreshold !== undefined) setAdminLowBalanceThreshold(data.lowBalanceThreshold);
        }
      } catch (err) {
        console.error('Failed to fetch admin notification prefs:', err);
      } finally {
        setAdminNotifLoaded(true);
      }
    };
    fetchAdminNotifPrefs();
  }, []);

  // When admin preferences load, update the weekPlan distance defaults
  useEffect(() => {
    if (!adminNotifLoaded || weekPlan.dateRange) return; // Only update fresh/empty forms
    setWeekPlan(prev => ({
      ...prev,
      days: prev.days.map(d => ({
        ...d,
        workouts: d.workouts.map(wo => ({
          ...wo,
          distanceUnit: wo.miles ? wo.distanceUnit : adminDistanceUnit,
        })),
      })),
    }));
  }, [adminNotifLoaded]);

  // Save admin notification preferences (called on every change)
  const saveAdminNotifPrefs = async (updatedNotifs: typeof notifications, email?: string, unit?: string, expanded?: boolean, dateFormat?: string, weightUnit?: string) => {
    try {
      await fetch('/api/notification-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workoutCompleted: updatedNotifs.workoutCompleted,
          workoutSkipped: updatedNotifs.workoutSkipped,
          workoutPartial: updatedNotifs.workoutPartial,
          clientMessage: updatedNotifs.clientMessage,
          dailySummary: updatedNotifs.dailySummary,
          ...(email !== undefined ? { notificationEmails: email } : {}),
          ...(unit !== undefined ? { distanceUnit: unit } : {}),
          ...(expanded !== undefined ? { defaultExpanded: expanded } : {}),
          ...(dateFormat !== undefined ? { dateFormat } : {}),
          ...(weightUnit !== undefined ? { weightUnit } : {}),
        }),
      });
    } catch (err) {
      console.error('Failed to save admin notification prefs:', err);
    }
  };

  // Helper: update a notification setting and auto-save
  const updateNotifSetting = (key: string, value: string) => {
    const updated = { ...notifications, [key]: value };
    setNotifications(updated);
    saveAdminNotifPrefs(updated);
  };

  // Save session management settings
  const saveSessionSettings = async (settings: { defaultSessionDuration?: number; defaultSessionTime?: string; defaultSessionLocation?: string; lowBalanceThreshold?: number }) => {
    try {
      await fetch('/api/notification-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
    } catch (err) {
      console.error('Failed to save session settings:', err);
    }
  };
  const [clientFilter, setClientFilter] = useState<"active" | "archived" | "all">("active");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [clientSearch, setClientSearch] = useState("");
  const [showWeekPicker, setShowWeekPicker] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(new Date(new Date().getFullYear(), new Date().getMonth()));
  const [selectedWeekStart, setSelectedWeekStart] = useState<Date | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [savingWeek, setSavingWeek] = useState(false);
  const [deletingWeekId, setDeletingWeekId] = useState<string | null>(null);
  const [newClientForm, setNewClientForm] = useState({ name: "", email: "", gender: "female" as "female" | "male", birthday: "", trackCycle: false });

  const [weekPlan, setWeekPlan] = useState<{ dateRange: string; focus: string; coachMessage: string; days: WeekPlanDay[] }>({
    dateRange: "", focus: "", coachMessage: "",
    days: [
      { day: "Monday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Tuesday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Wednesday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Thursday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Friday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Saturday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
      { day: "Sunday", sessionType: "remote" as "remote" | "in_person", sessionConflict: false, workouts: [{ type: "" as string, trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    ],
  });
  const updateDayPlan = (dayIndex: number, workoutIndex: number, field: string, value: string) => {
    const updated = [...weekPlan.days];
    const workouts = [...updated[dayIndex].workouts];
    // Switching the workout type drops the structure built for the old type. Otherwise a run
    // changed to Rest still carries its "1 x 10mi" and is saved as a rest day with a 10-mile plan.
    if (field === 'type' && workouts[workoutIndex].type !== value) {
      delete (workouts[workoutIndex] as any).structure;
      delete (workouts[workoutIndex] as any).crossTrainingStructure;
    }
    (workouts[workoutIndex] as Record<string, string>)[field] = value;
    let nextDay: any = { ...updated[dayIndex], workouts };
    // Re-reconcile rest/in-person when the workout TYPE changes.
    if (field === 'type') {
      const isRestDay = workouts.length > 0 && workouts.every(w => w.type === 'rest');
      if (nextDay.sessionConflict && !isRestDay) {
        // The day was flagged as "session on a rest day"; the coach has now given it a
        // real workout, so the scheduled in-person session applies again — restore it.
        nextDay = { ...nextDay, sessionType: 'in_person', sessionConflict: false };
      } else {
        nextDay = reconcileRestInPerson(nextDay);
      }
    }
    updated[dayIndex] = nextDay;
    setWeekPlan({ ...weekPlan, days: updated });
  };

  // Toggle distance unit for a workout: converts miles↔km (value, pace, structure)
  const handleToggleDistanceUnit = (dayIndex: number, workoutIndex: number) => {
    const updated = [...weekPlan.days];
    const workouts = [...updated[dayIndex].workouts];
    const wo = { ...workouts[workoutIndex] } as any;
    const oldUnit = wo.distanceUnit || 'mi';
    const newUnit = oldUnit === 'km' ? 'mi' : 'km';
    const factor = oldUnit === 'mi' ? 1.60934 : (1 / 1.60934); // mi→km or km→mi

    // Smart rounding: avoids floating-point drift on round-trip conversions
    // (e.g. 5km → 3.11mi → 5.01km). Snaps to nearest clean value if within tolerance.
    const smartRound = (num: number): string => {
      // Snap to integer if within 0.011 (max round-trip error from 2dp + conversion)
      const nearest = Math.round(num);
      if (Math.abs(num - nearest) < 0.011) return String(nearest);
      // Snap to nearest 0.5 if within 0.011 (e.g. 4.5, 7.5)
      const nearestHalf = Math.round(num * 2) / 2;
      if (Math.abs(num - nearestHalf) < 0.011) {
        return nearestHalf % 1 === 0 ? String(nearestHalf) : String(nearestHalf);
      }
      // Standard 2dp, strip trailing zero
      const rounded = Math.round(num * 100) / 100;
      if (rounded % 1 === 0) return String(rounded);
      const s = rounded.toFixed(2);
      return s.endsWith('0') ? s.slice(0, -1) : s;
    };

    // Convert main distance
    if (wo.miles && parseFloat(wo.miles) > 0) {
      wo.miles = smartRound(parseFloat(wo.miles) * factor);
    }

    // Convert pace (e.g. "10:00/mi" → "6:13/km", "7:00-7:30/mi" → "4:21-4:40/km")
    if (wo.paceTarget) {
      const convertSinglePace = (p: string, direction: 'toKm' | 'toMi'): string => {
        const m = p.match(/^(\d+):(\d+)$/);
        if (!m) return p;
        const totalSec = parseInt(m[1]) * 60 + parseInt(m[2]);
        const converted = direction === 'toKm' ? Math.round(totalSec / 1.60934) : Math.round(totalSec * 1.60934);
        return `${Math.floor(converted / 60)}:${(converted % 60).toString().padStart(2, '0')}`;
      };

      // Range pace with unit: "7:00-7:30/mi"
      const rangeMatch = wo.paceTarget.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)\/(mi|km)$/);
      if (rangeMatch) {
        const [_, p1, p2, unit] = rangeMatch;
        if (unit !== newUnit) {
          const dir = newUnit === 'km' ? 'toKm' : 'toMi';
          wo.paceTarget = `${convertSinglePace(p1, dir)}-${convertSinglePace(p2, dir)}/${newUnit}`;
        }
      } else {
        // Single pace with unit: "7:00/mi"
        const paceMatch = wo.paceTarget.match(/^(\d+:\d+)\/(mi|km)$/);
        if (paceMatch) {
          const [_, p, unit] = paceMatch;
          if (unit !== newUnit) {
            const dir = newUnit === 'km' ? 'toKm' : 'toMi';
            wo.paceTarget = `${convertSinglePace(p, dir)}/${newUnit}`;
          }
        } else {
          // Bare range: "7:00-7:30" (no unit) — convert and add unit
          const bareRange = wo.paceTarget.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)$/);
          if (bareRange) {
            // Assume it was entered in the OLD unit, convert to new
            const dir = newUnit === 'km' ? 'toKm' : 'toMi';
            wo.paceTarget = `${convertSinglePace(bareRange[1], dir)}-${convertSinglePace(bareRange[2], dir)}/${newUnit}`;
          } else {
            // Bare single: "7:00" (no unit) — convert and add unit
            const bareSingle = wo.paceTarget.match(/^(\d+:\d+)$/);
            if (bareSingle) {
              const dir = newUnit === 'km' ? 'toKm' : 'toMi';
              wo.paceTarget = `${convertSinglePace(bareSingle[1], dir)}/${newUnit}`;
            }
          }
        }
      }
    }

    // Convert structure values (miles↔km, leave meters alone)
    if (wo.structure) {
      // Convert TO the newUnit: anything not already in newUnit gets converted
      // meters always stay as meters
      const convertToNewUnit = (unit: string, value: string): { unit: string; value: string } => {
        if (unit === 'meters') return { unit, value }; // Never touch meters
        if (newUnit === 'km') {
          // Converting TO km: only 'miles' needs converting
          if (unit === 'miles') return { unit: 'km', value: value && parseFloat(value) > 0 ? smartRound(parseFloat(value) * 1.60934) : value };
          return { unit, value }; // Already km or something else
        } else {
          // Converting TO mi: only 'km' needs converting
          if (unit === 'km') return { unit: 'miles', value: value && parseFloat(value) > 0 ? smartRound(parseFloat(value) / 1.60934) : value };
          return { unit, value }; // Already miles or something else
        }
      };
      const s = { ...wo.structure };
      if (s.warmUp && s.warmUp.type === 'distance') {
        const c = convertToNewUnit(s.warmUp.unit, s.warmUp.value);
        s.warmUp = { ...s.warmUp, unit: c.unit, value: c.value };
      }
      if (s.coolDown && s.coolDown.type === 'distance') {
        const c = convertToNewUnit(s.coolDown.unit, s.coolDown.value);
        s.coolDown = { ...s.coolDown, unit: c.unit, value: c.value };
      }
      if (s.blocks) {
        s.blocks = s.blocks.map((block: any) => {
          const b = { ...block };
          if (b.work && b.work.type === 'distance') {
            const c = convertToNewUnit(b.work.unit, b.work.value);
            b.work = { ...b.work, unit: c.unit, value: c.value };
          }
          if (b.recovery && b.recovery.type === 'distance') {
            const c = convertToNewUnit(b.recovery.unit, b.recovery.value);
            b.recovery = { ...b.recovery, unit: c.unit, value: c.value };
          }
          if (b.fartlekRest && b.fartlekRest.type === 'distance') {
            const c = convertToNewUnit(b.fartlekRest.unit, b.fartlekRest.value);
            b.fartlekRest = { ...b.fartlekRest, unit: c.unit, value: c.value };
          }
          // Convert block-level pace
          if (b.pace) {
            const convertBlockPace = (p: string): string => {
              const dir = newUnit === 'km' ? 'toKm' : 'toMi';
              const convP = (val: string): string => {
                const m = val.match(/^(\d+):(\d+)$/);
                if (!m) return val;
                const ts = parseInt(m[1]) * 60 + parseInt(m[2]);
                const cv = dir === 'toKm' ? Math.round(ts / 1.60934) : Math.round(ts * 1.60934);
                return `${Math.floor(cv / 60)}:${(cv % 60).toString().padStart(2, '0')}`;
              };
              // Range with unit
              const rm = p.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)\/(mi|km)$/);
              if (rm && rm[3] !== newUnit) return `${convP(rm[1])}-${convP(rm[2])}/${newUnit}`;
              if (rm) return p;
              // Single with unit
              const sm = p.match(/^(\d+:\d+)\/(mi|km)$/);
              if (sm && sm[2] !== newUnit) return `${convP(sm[1])}/${newUnit}`;
              if (sm) return p;
              // Bare range
              const br = p.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)$/);
              if (br) return `${convP(br[1])}-${convP(br[2])}/${newUnit}`;
              // Bare single
              const bs = p.match(/^(\d+:\d+)$/);
              if (bs) return `${convP(bs[1])}/${newUnit}`;
              return p;
            };
            b.pace = convertBlockPace(b.pace);
          }
          if (b.segments) {
            b.segments = b.segments.map((seg: any) => {
              if (seg.type === 'distance') {
                const c = convertToNewUnit(seg.unit, seg.value);
                seg = { ...seg, unit: c.unit, value: c.value };
              }
              // Convert segment-level pace
              if (seg.pace) {
                const dir = newUnit === 'km' ? 'toKm' : 'toMi';
                const convP = (val: string): string => {
                  const m = val.match(/^(\d+):(\d+)$/);
                  if (!m) return val;
                  const ts = parseInt(m[1]) * 60 + parseInt(m[2]);
                  const cv = dir === 'toKm' ? Math.round(ts / 1.60934) : Math.round(ts * 1.60934);
                  return `${Math.floor(cv / 60)}:${(cv % 60).toString().padStart(2, '0')}`;
                };
                const rm = seg.pace.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)\/(mi|km)$/);
                if (rm && rm[3] !== newUnit) seg.pace = `${convP(rm[1])}-${convP(rm[2])}/${newUnit}`;
                else {
                  const sm = seg.pace.match(/^(\d+:\d+)\/(mi|km)$/);
                  if (sm && sm[2] !== newUnit) seg.pace = `${convP(sm[1])}/${newUnit}`;
                  else {
                    const br = seg.pace.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)$/);
                    if (br) seg.pace = `${convP(br[1])}-${convP(br[2])}/${newUnit}`;
                    else {
                      const bs = seg.pace.match(/^(\d+:\d+)$/);
                      if (bs) seg.pace = `${convP(bs[1])}/${newUnit}`;
                    }
                  }
                }
              }
              return seg;
            });
          }
          return b;
        });
      }
      wo.structure = s;
    }

    wo.distanceUnit = newUnit;
    workouts[workoutIndex] = wo;
    updated[dayIndex] = { ...updated[dayIndex], workouts };
    setWeekPlan({ ...weekPlan, days: updated });
  };
  const addWorkoutToDay = (dayIndex: number) => {
    const updated = [...weekPlan.days];
    updated[dayIndex] = { ...updated[dayIndex], workouts: [...updated[dayIndex].workouts, { type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] };
    setWeekPlan({ ...weekPlan, days: updated });
  };
  const removeWorkoutFromDay = (dayIndex: number, workoutIndex: number) => {
    const updated = [...weekPlan.days];
    const workouts = updated[dayIndex].workouts.filter((_, wi) => wi !== workoutIndex);
    updated[dayIndex] = { ...updated[dayIndex], workouts: workouts.length > 0 ? workouts : [{ type: "rest", trainingType: "Rest", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] };
    setWeekPlan({ ...weekPlan, days: updated });
  };

  const getMonday = (d: Date) => { const date = new Date(d); const day = date.getDay(); const diff = day === 0 ? -6 : 1 - day; date.setDate(date.getDate() + diff); return date; };
  const formatDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const getWeeksInMonth = (month: Date) => { const weeks: Date[][] = []; const firstDay = new Date(month.getFullYear(), month.getMonth(), 1); const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0); let current = getMonday(firstDay); while (current <= lastDay || weeks.length < 5) { const week: Date[] = []; for (let i = 0; i < 7; i++) { week.push(new Date(current)); current.setDate(current.getDate() + 1); } weeks.push(week); if (current > lastDay && weeks.length >= 4) break; } return weeks; };
  const [weekDateWarning, setWeekDateWarning] = useState("");
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [aiReasoning, setAiReasoning] = useState("");
  const [aiError, setAiError] = useState("");
  const [aiCoachNotes, setAiCoachNotes] = useState("");
  const [aiCredits, setAiCredits] = useState<{ used: number; total: number } | null>(null);

  // Enforce the rule: a rest day can never be an in-person coached session.
  // If a day is marked in-person but its workout(s) are all "rest", keep it remote
  // and set sessionConflict=true so the coach sees a warning (their schedule has an
  // in-person session on a day the program says is rest). Non-rest in-person days and
  // remote days pass through with sessionConflict=false.
  const reconcileRestInPerson = <T extends { sessionType: "remote" | "in_person"; workouts: { type: string }[] },>(day: T): T & { sessionConflict: boolean } => {
    const isRestDay = day.workouts.length > 0 && day.workouts.every(w => w.type === 'rest');
    if (day.sessionType === 'in_person' && isRestDay) {
      return { ...day, sessionType: 'remote', sessionConflict: true };
    }
    return { ...day, sessionConflict: false };
  };

  // AI credits fetch — DISABLED (AI features removed for cost savings)
  const selectWeek = (monday: Date) => {
    const sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);
    setSelectedWeekStart(monday);
    const dateRange = `${formatDate(monday)} - ${formatDate(sunday)}`;
    
    // Build a set of dates in this week that have actual scheduled sessions
    const weekDates: Record<string, string> = {}; // dayName → YYYY-MM-DD
    const daysInOrder = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      weekDates[daysInOrder[i]] = dateStr;
    }

    // Check which days in this week have actual sessions scheduled
    const daysWithSessions = new Set<string>();
    for (const [dayName, dateStr] of Object.entries(weekDates)) {
      if (clientSessionDates.includes(dateStr)) {
        daysWithSessions.add(dayName);
      }
    }

    // If no session dates found for this week, fall back to recurring pattern
    const useSessionDates = daysWithSessions.size > 0;
    
    const billingMode = activePlan?.billingMode;
    const dayNameToIndex: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 };

    const updatedDays = weekPlan.days.map(day => {
      let isInPersonDay: boolean;
      
      if (useSessionDates) {
        // Use actual scheduled sessions for this specific week
        isInPersonDay = daysWithSessions.has(day.day);
      } else {
        // Fallback to recurring pattern
        isInPersonDay = clientRecurringDays.includes(dayNameToIndex[day.day]);
      }
      
      // A rest day can never be in-person. If a day is scheduled in-person but its
      // (already-present) workout is a rest day, keep it remote and flag the conflict
      // so the coach is warned. reconcileRestInPerson centralizes this rule.
      if (billingMode === 'hybrid') {
        return reconcileRestInPerson({ ...day, sessionType: isInPersonDay ? 'in_person' as const : 'remote' as const });
      } else if (billingMode === 'per_session') {
        if (isInPersonDay) {
          return reconcileRestInPerson({ ...day, sessionType: 'in_person' as const });
        } else {
          return { ...day, sessionType: 'remote' as const, sessionConflict: false, workouts: [{ ...day.workouts[0], type: 'rest' }] };
        }
      }
      return { ...day, sessionConflict: false };
    });
    
    setWeekPlan({ ...weekPlan, dateRange, days: updatedDays });
    setShowWeekPicker(false);

    // Check if a week already exists for this date range (published or draft)
    const clientData = clients.find(c => c.id === selectedClient);
    const existingWeek = clientData?.weeks.find(w => w.dateRange === dateRange);
    if (existingWeek && existingWeek.weekId !== editingDraftId) {
      setWeekDateWarning(`A week already exists for ${dateRange} (${existingWeek.status}). You cannot create a duplicate. Go to ${existingWeek.status === 'draft' ? 'Drafts' : 'Training & Logs'} to view or edit it.`);
      return;
    }

    // Validate against active plan dates — but SKIP for per_session clients,
    // who don't have a fixed program period (their plan has no real date range).
    if (activePlan?.billingMode === 'per_session') {
      setWeekDateWarning("");
    } else if (activePlan && activePlan.startDate && activePlan.endDate) {
      const planStart = new Date(activePlan.startDate + 'T00:00:00');
      const planEnd = new Date(activePlan.endDate + 'T00:00:00');
      planStart.setHours(0, 0, 0, 0);
      planEnd.setHours(23, 59, 59, 999);
      const weekStart = new Date(monday);
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(sunday);
      weekEnd.setHours(0, 0, 0, 0);
      if (weekStart < planStart || weekEnd > planEnd) {
        const fmt = (d: Date) => { const day = d.getDate(); const m = d.toLocaleDateString('en-US', { month: 'long' }); const y = d.getFullYear(); return adminDateFormat === 'DD/MM/YYYY' ? `${day} ${m} ${y}` : `${m} ${day}, ${y}`; };
        setWeekDateWarning(`This week falls outside the active plan (${fmt(planStart)} – ${fmt(planEnd)}). You won't be able to save until you select a week within the plan dates, or update the plan dates in the Account tab.`);
      } else {
        setWeekDateWarning("");
      }
    } else {
      setWeekDateWarning("");
    }
  };

  const [clients, setClients] = useState<Client[]>([]);
  const [loadingClients, setLoadingClients] = useState(true);
  const [loggedInUser, setLoggedInUser] = useState<string>("");
  const [loggedInUserId, setLoggedInUserId] = useState<string>("");
  const [adminAvatarUrl, setAdminAvatarUrl] = useState<string | null>(null);
  const [myAccessLevel, setMyAccessLevel] = useState<string>("all_clients");
  const [myCoachLevel, setMyCoachLevel] = useState<string>("account_coach");
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  // All coaches in the system (for multi-coach dropdown)
  type CoachOption = { id: string; name: string; email: string; accessLevel?: string; coachLevel?: string };
  const [allCoaches, setAllCoaches] = useState<CoachOption[]>([]);
  const [showCoachDropdown, setShowCoachDropdown] = useState(false);
  const [coachAssigning, setCoachAssigning] = useState(false);

  // Manage coaches state
  const [showInviteCoachForm, setShowInviteCoachForm] = useState(false);
  const [newCoachForm, setNewCoachForm] = useState({ name: "", email: "", accessLevel: "all_clients" as "all_clients" | "own_clients", coachLevel: "coach" as "account_coach" | "coach" });
  const [creatingCoach, setCreatingCoach] = useState(false);
  const [editingCoachId, setEditingCoachId] = useState<string | null>(null);
  const [editCoachForm, setEditCoachForm] = useState({ name: "", email: "", accessLevel: "all_clients" as "all_clients" | "own_clients", coachLevel: "account_coach" as "account_coach" | "coach" });
  const [createCoachError, setCreateCoachError] = useState("");
  const [createCoachSuccess, setCreateCoachSuccess] = useState("");
  const [deletingCoachId, setDeletingCoachId] = useState<string | null>(null);

  // Fetch all coaches in the system. When a super admin is viewing as a coach,
  // scope to the viewed coach's org so the list is that coach's team, not ours.
  useEffect(() => {
    if (!superAdminScopeReady) return;
    const fetchCoaches = async () => {
      try {
        const scopeParams = new URLSearchParams();
        if (superAdminTargetOrgId) scopeParams.set('org', superAdminTargetOrgId);
        if (superAdminTargetCoachId) scopeParams.set('coach', superAdminTargetCoachId);
        const sq = scopeParams.toString();
        const res = await fetch(`/api/coaches${sq ? `?${sq}` : ''}`);
        if (res.ok) {
          const data = await res.json();
          setAllCoaches(data.map((c: any) => ({ id: c.id, name: c.name, email: c.email, accessLevel: c.accessLevel || 'all_clients', coachLevel: c.coachLevel || 'account_coach' })));
        }
      } catch (err) { console.error('Failed to fetch coaches:', err); }
    };
    fetchCoaches();
  }, [superAdminScopeReady, superAdminTargetOrgId, superAdminTargetCoachId]);

  // Assign a coach to the selected client
  const handleAssignCoach = async (coachId: string) => {
    const client = clients.find(c => c.id === selectedClient);
    if (!client?.clientId) return;

    // Check access level restriction
    const coachToAssign = allCoaches.find(c => c.id === coachId);
    if (coachToAssign?.accessLevel === 'own_clients') {
      // Check if this coach is already assigned to this client
      const alreadyAssigned = client.coaches.some(cc => cc.coachId === coachId);
      if (!alreadyAssigned) {
        alert(`${coachToAssign.name} has "Own Clients Only" access and cannot be added to clients they don't already manage. Change their access level in Manage Coaches to "Access All Clients" first.`);
        setShowCoachDropdown(false);
        return;
      }
    }

    setCoachAssigning(true);
    try {
      const isFirst = client.coaches.length === 0;
      const res = await fetch('/api/coaches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: client.clientId, coachId, isDefault: isFirst }),
      });
      if (res.ok) {
        const coachName = allCoaches.find(c => c.id === coachId)?.name || 'Unknown';
        setClients(prev => prev.map(c => c.id === selectedClient ? {
          ...c,
          coaches: [...c.coaches, { coachId, coachName, isDefault: isFirst }],
        } : c));
      }
    } catch (err) { console.error('Failed to assign coach:', err); }
    finally { setCoachAssigning(false); setShowCoachDropdown(false); }
  };

  // Remove a coach from the selected client
  const handleRemoveCoach = async (coachId: string) => {
    const client = clients.find(c => c.id === selectedClient);
    if (!client?.clientId) return;
    try {
      const res = await fetch('/api/coaches', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: client.clientId, coachId }),
      });
      if (res.ok) {
        // If we removed the default, the API auto-promotes the next one
        const wasDefault = client.coaches.find(c => c.coachId === coachId)?.isDefault;
        const remaining = client.coaches.filter(c => c.coachId !== coachId);
        if (wasDefault && remaining.length > 0) remaining[0].isDefault = true;
        setClients(prev => prev.map(c => c.id === selectedClient ? { ...c, coaches: remaining } : c));
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to remove coach');
      }
    } catch (err) { console.error('Failed to remove coach:', err); }
  };

  // Set a coach as default for the selected client
  const handleSetDefaultCoach = async (coachId: string) => {
    const client = clients.find(c => c.id === selectedClient);
    if (!client?.clientId) return;
    try {
      const res = await fetch('/api/coaches', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: client.clientId, coachId }),
      });
      if (res.ok) {
        setClients(prev => prev.map(c => c.id === selectedClient ? {
          ...c,
          coaches: c.coaches.map(coach => ({ ...coach, isDefault: coach.coachId === coachId })),
        } : c));
      }
    } catch (err) { console.error('Failed to set default coach:', err); }
  };

  // Invite a new coach to the system
  const handleInviteCoach = async () => {
    if (!newCoachForm.name.trim() || !newCoachForm.email.trim()) return;
    setCreatingCoach(true);
    setCreateCoachError("");
    setCreateCoachSuccess("");
    try {
      const res = await fetch('/api/coaches/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newCoachForm.name.trim(), email: newCoachForm.email.trim(), accessLevel: newCoachForm.accessLevel, coachLevel: newCoachForm.coachLevel }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateCoachError(data.error || 'Failed to invite coach');
      } else {
        setCreateCoachSuccess(`Invite sent to ${newCoachForm.email}!`);
        setNewCoachForm({ name: "", email: "", accessLevel: "all_clients", coachLevel: "coach" });
        // Refresh the coaches list
        const coachRes = await fetch('/api/coaches');
        if (coachRes.ok) {
          const coachData = await coachRes.json();
          setAllCoaches(coachData.map((c: any) => ({ id: c.id, name: c.name, email: c.email, accessLevel: c.accessLevel || 'all_clients', coachLevel: c.coachLevel || 'account_coach' })));
        }
        setTimeout(() => setCreateCoachSuccess(""), 5000);
      }
    } catch (err) {
      setCreateCoachError('Network error. Please try again.');
    } finally {
      setCreatingCoach(false);
    }
  };

  // Delete/deactivate a coach from the system
  const handleDeleteCoach = async (coachId: string) => {
    const coach = allCoaches.find(c => c.id === coachId);
    if (!confirm(`Are you sure you want to remove ${coach?.name || 'this coach'}? They will lose admin access. Their existing week plans and comments will remain.`)) return;
    setDeletingCoachId(coachId);
    try {
      const res = await fetch('/api/coaches/invite', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coachId }),
      });
      if (res.ok) {
        setAllCoaches(prev => prev.filter(c => c.id !== coachId));
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to remove coach');
      }
    } catch (err) {
      console.error('Failed to delete coach:', err);
    } finally {
      setDeletingCoachId(null);
    }
  };

  // Fetch logged-in user name
  useEffect(() => {
    const fetchMe = async () => {
      try {
        const { createClient } = await import('@/lib/supabase/client');
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: profile } = await supabase.from('users').select('name, avatar_url, access_level, coach_level, is_super_admin').eq('id', user.id).single();
          // is_super_admin always reflects the REAL user (it gates returning to
          // the super-admin console, which is correct to hide while viewing).
          if (profile?.is_super_admin) setIsSuperAdmin(true);
          // When impersonating a coach, the account identity (id, name, photo,
          // coach level) belongs to the VIEWED coach — the target-coach effect
          // sets those. Only load the real user's identity when NOT impersonating,
          // so role-gated UI ("Manage Coaches", the "You" tag, client grouping)
          // reflects the coach being viewed rather than the super admin.
          const impersonating = sessionStorage.getItem('superadmin_viewing') === 'true'
            && !!sessionStorage.getItem('superadmin_target_org');
          if (!impersonating) {
            setLoggedInUserId(user.id);
            if (profile?.access_level) setMyAccessLevel(profile.access_level);
            if (profile?.coach_level) setMyCoachLevel(profile.coach_level);
            setLoggedInUser(profile?.name || user.email || '');
            if (profile?.avatar_url) setAdminAvatarUrl(profile.avatar_url);
          }
        }
      } catch (err) { console.error(err); }
    };
    fetchMe();
  }, []);
  const [createError, setCreateError] = useState("");
  const [createLoading, setCreateLoading] = useState(false);
  const [resendingInvite, setResendingInvite] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [copyingLink, setCopyingLink] = useState(false);
  const [copyLinkStatus, setCopyLinkStatus] = useState<'idle' | 'copied' | 'shown'>('idle');
  const [unreadByClient, setUnreadByClient] = useState<Record<string, number>>({});
  const [totalUnread, setTotalUnread] = useState(0);
  const [clientsWithComments, setClientsWithComments] = useState<Set<string>>(new Set());

  // Templates state
  type Template = { id: string; name: string; type: "week" | "day"; category: string; data: any; created_at: string };
  const [templates, setTemplates] = useState<Template[]>([]);
  const [showSaveWeekTemplate, setShowSaveWeekTemplate] = useState(false);
  const [showSaveDayTemplate, setShowSaveDayTemplate] = useState<number | null>(null);
  const [showLoadDayTemplate, setShowLoadDayTemplate] = useState<number | null>(null);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editTemplateName, setEditTemplateName] = useState("");
  const [editTemplateCategory, setEditTemplateCategory] = useState("");
  const [editTemplateFocus, setEditTemplateFocus] = useState("");
  const [editTemplateCoachMessage, setEditTemplateCoachMessage] = useState("");
  const [editTemplateDays, setEditTemplateDays] = useState<any[]>([]);
  const [savingTemplateEdit, setSavingTemplateEdit] = useState(false);
  const [editingDayTemplateId, setEditingDayTemplateId] = useState<string | null>(null);
  const [editDayTemplateName, setEditDayTemplateName] = useState("");
  const [editDayTemplateCategory, setEditDayTemplateCategory] = useState("");
  const [editDayTemplateData, setEditDayTemplateData] = useState<any>({});
  const [creatingWeekTemplate, setCreatingWeekTemplate] = useState(false);
  const [creatingDayTemplate, setCreatingDayTemplate] = useState(false);
  const [newWeekTemplateName, setNewWeekTemplateName] = useState("");
  const [newWeekTemplateCategory, setNewWeekTemplateCategory] = useState("");
  const [newWeekTemplateFocus, setNewWeekTemplateFocus] = useState("");
  const [newWeekTemplateCoachMessage, setNewWeekTemplateCoachMessage] = useState("");
  const [newWeekTemplateDays, setNewWeekTemplateDays] = useState([
    { day: "Monday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Tuesday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Wednesday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Thursday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Friday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Saturday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
    { day: "Sunday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
  ]);
  const [newDayTemplateName, setNewDayTemplateName] = useState("");
  const [newDayTemplateCategory, setNewDayTemplateCategory] = useState("");
  const [newDayTemplateData, setNewDayTemplateData] = useState<any>({ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" });
  const [templateName, setTemplateName] = useState("");
  const [templateCategory, setTemplateCategory] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Fetch templates
  const fetchTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/templates');
      if (res.ok) {
        const data = await res.json();
        setTemplates(data);
      }
    } catch (err) {
      console.error('Failed to fetch templates:', err);
    }
  }, []);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  // Fetch exercise library
  const fetchExerciseLibrary = useCallback(async () => {
    try {
      const res = await fetch('/api/exercise-library');
      if (res.ok) {
        const data = await res.json();
        setExerciseLibrary(data);
      }
    } catch (err) {
      console.error('Failed to fetch exercise library:', err);
    }
  }, []);

  useEffect(() => {
    fetchExerciseLibrary();
  }, [fetchExerciseLibrary]);

  type ProgramTemplate = { id: string; name: string; category: string; data: { totalWeeks: number; weeks: any[] }; created_at: string };
  const weekTemplates = templates.filter(t => t.type === 'week').sort((a, b) => a.name.localeCompare(b.name));
  const dayTemplates = templates.filter(t => t.type === 'day' && t.category !== '__exercise_library__').sort((a, b) => a.name.localeCompare(b.name));
  const programTemplates = templates.filter(t => t.type === 'program').sort((a, b) => a.name.localeCompare(b.name)) as ProgramTemplate[];

  // Template search state
  const [weekTemplateSearch, setWeekTemplateSearch] = useState("");
  const [showWeekTemplateDropdown, setShowWeekTemplateDropdown] = useState(false);
  const [dayTemplateSearch, setDayTemplateSearch] = useState("");

  // Template library expand/collapse state (default: all collapsed)
  const [expandedTemplateCategories, setExpandedTemplateCategories] = useState<Set<string>>(new Set());
  const [expandedTemplateItems, setExpandedTemplateItems] = useState<Set<string>>(new Set());
  const toggleTemplateCategory = (cat: string) => {
    setExpandedTemplateCategories(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat); else next.add(cat);
      return next;
    });
  };
  const toggleTemplateItem = (id: string) => {
    setExpandedTemplateItems(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const weekTemplateDropdownRef = useRef<HTMLDivElement>(null);

  // Filtered week templates based on search
  const filteredWeekTemplates = weekTemplates.filter(t => {
    if (!weekTemplateSearch.trim()) return true;
    const search = weekTemplateSearch.toLowerCase();
    return t.name.toLowerCase().includes(search) || (t.category || '').toLowerCase().includes(search);
  });

  // Group filtered week templates by category
  const weekTemplatesByCategory = filteredWeekTemplates.reduce((acc, t) => {
    const cat = t.category || 'Uncategorized';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(t);
    return acc;
  }, {} as Record<string, typeof filteredWeekTemplates>);

  // Program Templates state
  const [creatingProgram, setCreatingProgram] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);
  const [programName, setProgramName] = useState("");
  const [programCategory, setProgramCategory] = useState("");
  const [programTotalWeeks, setProgramTotalWeeks] = useState<number>(20);
  const [programWeeks, setProgramWeeks] = useState<any[]>([]);
  const [programExpandedWeek, setProgramExpandedWeek] = useState<number | null>(null);
  const [savingProgram, setSavingProgram] = useState(false);

  // Initialize program weeks array helper
  const initProgramWeeks = (totalWeeks: number) => {
    const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    return Array.from({ length: totalWeeks }, (_, i) => ({
      weekNumber: i + 1,
      label: "",
      days: dayNames.map(day => ({ day, workouts: [{ type: "", trainingType: "", miles: "", title: "", description: "", distanceUnit: adminDistanceUnit }] })),
    }));
  };

  // Save week as template
  const saveTemplateRef = useRef<HTMLDivElement>(null);
  const createWeekRef = useRef<HTMLDivElement>(null);
  const handleSaveWeekTemplate = async () => {
    if (!templateName.trim()) return;
    setSavingTemplate(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: templateName.trim(),
          type: 'week',
          category: templateCategory.trim() || null,
          data: {
            focus: weekPlan.focus,
            coachMessage: weekPlan.coachMessage,
            days: weekPlan.days,
          },
        }),
      });
      if (res.ok) {
        setShowSaveWeekTemplate(false);
        setTemplateName("");
        setTemplateCategory("");
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to save template:', err);
    } finally {
      setSavingTemplate(false);
    }
  };

  // Save individual day as template (saves the first workout of that day)
  const handleSaveDayTemplate = async (dayIndex: number) => {
    if (!templateName.trim()) return;
    setSavingTemplate(true);
    const day = weekPlan.days[dayIndex];
    const firstWorkout = day.workouts[0];
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: templateName.trim(),
          type: 'day',
          category: templateCategory.trim() || null,
          data: firstWorkout,
        }),
      });
      if (res.ok) {
        setShowSaveDayTemplate(null);
        setTemplateName("");
        setTemplateCategory("");
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to save day template:', err);
    } finally {
      setSavingTemplate(false);
    }
  };

  // Load week template into form
  const loadWeekTemplate = (template: Template) => {
    const data = template.data;
    // Handle both old format (flat days) and new format (days with workouts array)
    const days = (data.days || []).map((d: any) => {
      if (d.workouts) {
        // Ensure all workout fields are preserved including structure data
        return {
          ...d,
          workouts: d.workouts.map((wo: any) => ({
            type: wo.type || '',
            trainingType: wo.trainingType || '',
            title: wo.title || '',
            miles: wo.miles || '',
            description: wo.description || '',
            paceTarget: wo.paceTarget || '',
            location: wo.location || '',
            coachNotes: wo.coachNotes || '',
            distanceUnit: wo.type === 'swimming' ? undefined : (wo.distanceUnit || 'mi'),
            ...(wo.structure ? { structure: wo.structure } : {}),
            ...(wo.crossTrainingStructure ? { crossTrainingStructure: wo.crossTrainingStructure } : {}),
          })),
        };
      }
      return { day: d.day, workouts: [{ type: d.type || 'rest', trainingType: d.trainingType || '', title: d.title || '', miles: d.miles || '', description: d.description || '', paceTarget: d.paceTarget || '', location: d.location || '', coachNotes: d.coachNotes || '', distanceUnit: d.type === 'swimming' ? undefined : (d.distanceUnit || 'mi'), ...(d.structure ? { structure: d.structure } : {}), ...(d.crossTrainingStructure ? { crossTrainingStructure: d.crossTrainingStructure } : {}) }] };
    });
    // Templates don't carry a schedule; default to remote and reconcile rest days.
    const normalizedDays: WeekPlanDay[] = days.map((d: any) => reconcileRestInPerson({
      day: d.day,
      sessionType: (d.sessionType === 'in_person' ? 'in_person' : 'remote') as 'remote' | 'in_person',
      workouts: d.workouts,
    }));
    setWeekPlan({
      ...weekPlan,
      focus: data.focus || '',
      coachMessage: data.coachMessage || '',
      days: normalizedDays.length === 7 ? normalizedDays : weekPlan.days,
    });
  };

  // Load day template into a specific day (replaces first workout or adds)
  const loadDayTemplate = (dayIndex: number, template: Template) => {
    const data = template.data;
    const updated = [...weekPlan.days];
    // Replace the first workout with the template data (including structure/crossTrainingStructure)
    const newWorkout = { type: data.type || 'run', trainingType: data.trainingType || '', title: data.title || '', miles: data.miles || '', description: data.description || '', paceTarget: data.paceTarget || '', location: data.location || '', coachNotes: data.coachNotes || '', distanceUnit: data.type === 'swimming' ? undefined : (data.distanceUnit || 'mi'), ...(data.structure ? { structure: data.structure } : {}), ...(data.crossTrainingStructure ? { crossTrainingStructure: data.crossTrainingStructure } : {}) };
    if (updated[dayIndex].workouts.length === 1 && !updated[dayIndex].workouts[0].title) {
      // Replace the empty default
      updated[dayIndex] = { ...updated[dayIndex], workouts: [newWorkout] };
    } else {
      // Add as additional workout
      updated[dayIndex] = { ...updated[dayIndex], workouts: [...updated[dayIndex].workouts, newWorkout] };
    }
    setWeekPlan({ ...weekPlan, days: updated });
    setShowLoadDayTemplate(null);
  };

  // AI Suggest Week Plan
  const handleAiSuggest = async () => {
    const client = clients.find(c => c.id === selectedClient);
    if (!client || !client.clientId) return;

    setAiSuggesting(true);
    setAiReasoning("");
    setAiError("");

    try {
      const res = await fetch('/api/ai-suggest-week', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: client.clientId,
          dateRange: weekPlan.dateRange || null,
          coachNotes: aiCoachNotes || null,
          distanceUnit: adminDistanceUnit,
          weightUnit: adminWeightUnit,
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        setAiError(errData.error || 'Failed to generate suggestion');
        return;
      }

      const data = await res.json();
      const suggestion = data.suggestion;

      // Map AI suggestion into the weekPlan state format
      const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      const mappedDays = dayNames.map(dayName => {
        const aiDay = suggestion.days.find((d: any) => d.day === dayName);
        if (!aiDay || !aiDay.workouts || aiDay.workouts.length === 0) {
          return { day: dayName, workouts: [{ type: 'rest', trainingType: 'Rest', title: '', miles: '', description: '', paceTarget: '', location: '', coachNotes: '', distanceUnit: adminDistanceUnit }] };
        }
        return {
          day: dayName,
          workouts: aiDay.workouts.map((w: any) => ({
            type: w.type || 'rest',
            trainingType: w.trainingType || (w.type === 'rest' ? 'Rest' : ''),
            title: w.title || '',
            miles: w.miles?.toString() || '',
            description: w.description || '',
            paceTarget: w.paceTarget || '',
            location: w.location || '',
            coachNotes: w.coachNotes || '',
            distanceUnit: w.distanceUnit || adminDistanceUnit,
            structure: w.structure || undefined,
            crossTrainingStructure: w.crossTrainingStructure || undefined,
          })),
        };
      });

      setWeekPlan(prev => ({
        ...prev,
        focus: suggestion.focus || prev.focus,
        coachMessage: suggestion.coachMessage || prev.coachMessage,
        // Preserve the schedule-driven sessionType per day, then enforce rest => remote.
        days: mappedDays.map(md => {
          const prevDay = prev.days.find(d => d.day === md.day);
          return reconcileRestInPerson({ ...md, sessionType: prevDay?.sessionType ?? 'remote' });
        }),
      }));

      setAiReasoning(suggestion.reasoning || '');
    } catch (err: any) {
      setAiError(err.message || 'Failed to connect to AI service');
    } finally {
      setAiSuggesting(false);
    }
  };

  // Delete template
  const handleDeleteTemplate = async (templateId: string) => {
    if (!confirm('Are you sure you want to delete this template? This cannot be undone.')) return;
    try {
      let res = await fetch('/api/templates', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId }),
      });
      // Soft warning if a package uses this template — confirm, then proceed.
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        if (data?.warning === 'template_in_use') {
          if (!confirm(data.message || 'This template is used by one or more packages. Delete anyway?')) return;
          res = await fetch('/api/templates', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ templateId, confirm: true }),
          });
        }
      }
      if (res.ok) {
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to delete template:', err);
    }
  };

  // Start editing a week template inline
  const startEditingTemplate = (template: Template) => {
    setEditingTemplateId(template.id);
    setEditTemplateName(template.name);
    setEditTemplateCategory(template.category || '');
    setEditTemplateFocus(template.data.focus || '');
    setEditTemplateCoachMessage(template.data.coachMessage || '');
    // Normalize days to new format
    const days = (template.data.days || []).map((d: any) => {
      if (d.workouts) return d;
      return { day: d.day, workouts: [{ type: d.type || 'rest', trainingType: d.trainingType || '', title: d.title || '', miles: d.miles || '', description: d.description || '', paceTarget: d.paceTarget || '', location: d.location || '', coachNotes: d.coachNotes || '', distanceUnit: d.distanceUnit || 'mi' }] };
    });
    setEditTemplateDays(days);
  };

  // Save edited week template
  const handleSaveEditedTemplate = async () => {
    if (!editingTemplateId || !editTemplateName.trim()) return;
    setSavingTemplateEdit(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: editingTemplateId,
          name: editTemplateName.trim(),
          category: editTemplateCategory.trim() || null,
          data: {
            focus: editTemplateFocus,
            coachMessage: editTemplateCoachMessage,
            days: editTemplateDays,
          },
        }),
      });
      if (res.ok) {
        setEditingTemplateId(null);
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to update template:', err);
    } finally {
      setSavingTemplateEdit(false);
    }
  };

  // Start editing a day template inline
  const startEditingDayTemplate = (template: Template) => {
    setEditingDayTemplateId(template.id);
    setEditDayTemplateName(template.name);
    setEditDayTemplateCategory(template.category || '');
    setEditDayTemplateData({ ...template.data });
  };

  // Save edited day template
  const handleSaveEditedDayTemplate = async () => {
    if (!editingDayTemplateId || !editDayTemplateName.trim()) return;
    setSavingTemplateEdit(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: editingDayTemplateId,
          name: editDayTemplateName.trim(),
          category: editDayTemplateCategory.trim() || null,
          data: editDayTemplateData,
        }),
      });
      if (res.ok) {
        setEditingDayTemplateId(null);
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to update day template:', err);
    } finally {
      setSavingTemplateEdit(false);
    }
  };

  // Create a new week template from scratch
  const handleCreateWeekTemplate = async () => {
    if (!newWeekTemplateName.trim()) return;
    setSavingTemplate(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newWeekTemplateName.trim(),
          type: 'week',
          category: newWeekTemplateCategory.trim() || null,
          data: {
            focus: newWeekTemplateFocus,
            coachMessage: newWeekTemplateCoachMessage,
            days: newWeekTemplateDays,
          },
        }),
      });
      if (res.ok) {
        setCreatingWeekTemplate(false);
        setNewWeekTemplateName("");
        setNewWeekTemplateCategory("");
        setNewWeekTemplateFocus("");
        setNewWeekTemplateCoachMessage("");
        setNewWeekTemplateDays([
          { day: "Monday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Tuesday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Wednesday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Thursday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Friday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Saturday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          { day: "Sunday", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
        ]);
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to create week template:', err);
    } finally {
      setSavingTemplate(false);
    }
  };

  // Create a new day template from scratch
  const handleCreateDayTemplate = async () => {
    if (!newDayTemplateName.trim()) return;
    setSavingTemplate(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newDayTemplateName.trim(),
          type: 'day',
          category: newDayTemplateCategory.trim() || null,
          data: newDayTemplateData,
        }),
      });
      if (res.ok) {
        setCreatingDayTemplate(false);
        setNewDayTemplateName("");
        setNewDayTemplateCategory("");
        setNewDayTemplateData({ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" });
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to create day template:', err);
    } finally {
      setSavingTemplate(false);
    }
  };

  // === Program Template Handlers ===
  const handleCreateProgram = async () => {
    if (!programName.trim() || programWeeks.length === 0) return;
    setSavingProgram(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: programName.trim(),
          type: 'program',
          category: programCategory.trim() || null,
          data: { totalWeeks: programTotalWeeks, weeks: programWeeks },
        }),
      });
      if (res.ok) {
        setCreatingProgram(false);
        setProgramName("");
        setProgramCategory("");
        setProgramTotalWeeks(20);
        setProgramWeeks([]);
        setProgramExpandedWeek(null);
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to create program template:', err);
    } finally {
      setSavingProgram(false);
    }
  };

  const handleSaveEditedProgram = async () => {
    if (!editingProgramId || !programName.trim()) return;
    setSavingProgram(true);
    try {
      const res = await fetch('/api/templates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: editingProgramId,
          name: programName.trim(),
          category: programCategory.trim() || null,
          data: { totalWeeks: programTotalWeeks, weeks: programWeeks },
        }),
      });
      if (res.ok) {
        setEditingProgramId(null);
        setProgramName("");
        setProgramCategory("");
        setProgramTotalWeeks(20);
        setProgramWeeks([]);
        setProgramExpandedWeek(null);
        fetchTemplates();
      }
    } catch (err) {
      console.error('Failed to update program template:', err);
    } finally {
      setSavingProgram(false);
    }
  };

  const handleDeleteProgram = async (id: string) => {
    if (!confirm("Delete this program template? This cannot be undone.")) return;
    try {
      let res = await fetch('/api/templates', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: id }),
      });
      // Soft warning: the template is used by one or more packages. Confirm,
      // then re-send with confirm:true to proceed (packages are unlinked, not
      // deleted — they just won't load a program for new clients).
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        if (data?.warning === 'template_in_use') {
          if (!confirm(data.message || 'This template is used by one or more packages. Delete anyway?')) return;
          res = await fetch('/api/templates', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ templateId: id, confirm: true }),
          });
        }
      }
      fetchTemplates();
    } catch (err) {
      console.error('Failed to delete program template:', err);
    }
  };

  const startEditingProgram = (prog: ProgramTemplate) => {
    setEditingProgramId(prog.id);
    setProgramName(prog.name);
    setProgramCategory(prog.category || '');
    setProgramTotalWeeks(prog.data.totalWeeks);
    setProgramWeeks(prog.data.weeks || []);
    setProgramExpandedWeek(null);
  };

  // Fetch unread message counts
  useEffect(() => {
    const fetchUnread = async () => {
      try {
        const res = await fetch('/api/messages/unread');
        if (res.ok) {
          const data = await res.json();
          setUnreadByClient(data.byClient || {});
          setTotalUnread(data.total || 0);
        }
      } catch (err) {
        console.error('Failed to fetch unread counts:', err);
      }
    };
    fetchUnread();
    // Poll every 30 seconds for new messages
    const interval = setInterval(fetchUnread, 30000);
    return () => clearInterval(interval);
  }, []);

  // Fetch clients with recent workout comments (for purple dot indicator)
  useEffect(() => {
    const fetchCommentIndicators = async () => {
      try {
        const res = await fetch('/api/workout-comments/unread');
        if (res.ok) {
          const data = await res.json();
          setClientsWithComments(new Set(data.clientUserIds || []));
        }
      } catch (err) {
        console.error('Failed to fetch comment indicators:', err);
      }
    };
    fetchCommentIndicators();
    const interval = setInterval(fetchCommentIndicators, 60000);
    return () => clearInterval(interval);
  }, []);

  // Fetch clients from API
  const fetchClients = useCallback(async () => {
    if (!superAdminScopeReady) return;
    const requestId = ++clientsRequestIdRef.current;
    try {
      const scopeParams = new URLSearchParams();
      if (superAdminTargetOrgId) scopeParams.set('org', superAdminTargetOrgId);
      if (superAdminTargetCoachId) scopeParams.set('coach', superAdminTargetCoachId);
      const scopeQuery = scopeParams.toString();
      const res = await fetch(`/api/clients${scopeQuery ? `?${scopeQuery}` : ''}`);
      const data = await res.json();
      if (requestId !== clientsRequestIdRef.current) return;
      if (res.ok) {
        const mapped: Client[] = data.map((c: any) => ({
          id: c.userId,
          clientId: c.clientId || null,
          name: c.name || '',
          email: c.email || '',
          gender: c.gender || 'female',
          goal: c.goal || '',
          hasActivePlan: !!c.hasActivePlan,
          startDate: c.startDate || '',
          planDuration: c.planEnd || '',
          owed: c.owed || 0,
          paid: c.paid || 0,
          status: c.status === 'inactive' ? 'archived' : 'active',
          inviteStatus: c.inviteStatus || 'accepted',
          stravaProfileUrl: c.stravaProfileUrl || null,
          stravaConnected: c.stravaConnected || false,
          avatarUrl: c.avatarUrl || null,
          weeks: [],
          messages: [],
          birthday: c.birthday || null,
          cycleTrackingConsented: c.cycleTrackingConsented ?? null,
          coaches: (c.coaches || []).map((coach: any) => ({
            coachId: coach.coachId,
            coachName: coach.coachName || 'Unknown',
            isDefault: coach.isDefault || false,
          })),
        }));
        setClients(mapped);

        // Immediately fetch drafts for all clients in parallel
        const clientsWithIds = mapped.filter(c => c.clientId);
        if (clientsWithIds.length > 0) {
          const draftResults = await Promise.all(
            clientsWithIds.map(async (client) => {
              try {
                const wRes = await fetch(`/api/weeks?client_id=${client.clientId}`);
                if (wRes.ok) {
                  const wData = await wRes.json();
                  const drafts = wData.filter((w: any) => w.status === 'draft');
                  if (drafts.length > 0) {
                    return {
                      clientId: client.id,
                      drafts: drafts.map((w: any) => ({
                        weekId: w.weekId,
                        label: w.dateRange,
                        dateRange: w.dateRange,
                        focus: w.focus || '',
                        coachMessage: w.coachMessage || '',
                        status: 'draft' as const,
                        clientWorkouts: [],
                        workouts: (w.workouts || []).map((wo: any) => ({
                          id: wo.id, day: wo.day || '', date: '', type: wo.type || 'run',
                          trainingType: wo.trainingType || '', title: wo.title || '',
                          miles: wo.miles, distanceUnit: wo.distanceUnit,
                          description: wo.description || '', paceTarget: wo.paceTarget || '',
                          location: wo.location || '', coachNotes: wo.coachNotes || '',
                          completed: wo.completed || false, stravaSynced: wo.stravaSynced || false,
                          stravaActivityName: wo.stravaActivityName || null,
                          status: wo.status || undefined,
                          skipReason: wo.skipReason || undefined, log: wo.log || undefined,
                          structure: wo.structure || null,
                        })),
                      })),
                    };
                  }
                }
              } catch (err) { console.error('Failed to fetch drafts for', client.name, err); }
              return null;
            })
          );

          if (requestId !== clientsRequestIdRef.current) return;

          // Apply all drafts in one state update
          const draftsMap = new Map<string, any[]>();
          for (const result of draftResults) {
            if (result) draftsMap.set(result.clientId, result.drafts);
          }
          if (draftsMap.size > 0) {
            setClients(prev => prev.map(c => {
              const clientDrafts = draftsMap.get(c.id);
              if (!clientDrafts) return c;
              const existingIds = new Set(c.weeks.map(w => w.weekId));
              const newDrafts = clientDrafts.filter(w => !existingIds.has(w.weekId));
              return newDrafts.length > 0 ? { ...c, weeks: [...c.weeks, ...newDrafts] } : c;
            }));
          }
        }
      }
    } catch (err) {
      console.error('Failed to fetch clients:', err);
    } finally {
      if (requestId === clientsRequestIdRef.current) setLoadingClients(false);
    }
  }, [superAdminScopeReady, superAdminTargetOrgId, superAdminTargetCoachId]);

  useEffect(() => {
    fetchClients();
  }, [fetchClients]);

  // Fetch pending session requests for the dashboard widget
  const fetchPendingRequests = useCallback(async () => {
    if (!superAdminScopeReady) return;
    const requestId = ++pendingRequestsRequestIdRef.current;
    try {
      const scopeParams = new URLSearchParams({ pending: 'true' });
      if (superAdminTargetOrgId) scopeParams.set('org', superAdminTargetOrgId);
      if (superAdminTargetCoachId) scopeParams.set('coach', superAdminTargetCoachId);
      const res = await fetch(`/api/session-requests?${scopeParams.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (requestId === pendingRequestsRequestIdRef.current) setPendingRequests(data);
      }
    } catch {}
  }, [superAdminScopeReady, superAdminTargetOrgId, superAdminTargetCoachId]);
  useEffect(() => {
    fetchPendingRequests();
  }, [fetchPendingRequests]);

  // Fetch upcoming sessions (next 7 days) for the dashboard widget
  const fetchUpcomingSessions = useCallback(async () => {
    if (!superAdminScopeReady) return;
    const requestId = ++upcomingSessionsRequestIdRef.current;
    try {
      const scopeParams = new URLSearchParams({ upcoming: 'true', days: '7' });
      if (superAdminTargetOrgId) scopeParams.set('org', superAdminTargetOrgId);
      if (superAdminTargetCoachId) scopeParams.set('coach', superAdminTargetCoachId);
      const res = await fetch(`/api/sessions?${scopeParams.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (requestId === upcomingSessionsRequestIdRef.current) setUpcomingSessions(data);
      }
    } catch {}
  }, [superAdminScopeReady, superAdminTargetOrgId, superAdminTargetCoachId]);
  useEffect(() => {
    fetchUpcomingSessions();
  }, [fetchUpcomingSessions]);

  // Mark a session status from the dashboard, then refresh
  const dashboardMarkSession = async (sessionId: string, status: string) => {
    try {
      const res = await fetch('/api/sessions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, status }),
      });
      if (res.ok) fetchUpcomingSessions();
    } catch {}
  };

  const resolvePendingRequest = async (requestId: string) => {
    try {
      const res = await fetch('/api/session-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId }),
      });
      if (res.ok) fetchPendingRequests();
    } catch {}
  };

  // Create new client via API
  const handleCreateClient = async () => {
    setCreateError("");
    setCreateLoading(true);
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newClientForm.name,
          email: newClientForm.email,
          gender: newClientForm.gender,
          birthday: newClientForm.birthday || null,
          trackCycle: newClientForm.gender === 'female' ? newClientForm.trackCycle : false,
          // When a super admin is viewing as a coach, create the client under
          // that coach's account, not the super admin's own.
          ...(superAdminTargetOrgId ? { org: superAdminTargetOrgId } : {}),
          ...(superAdminTargetCoachId ? { coach: superAdminTargetCoachId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error || 'Failed to create client');
      } else {
        setShowCreateClient(false);
        setNewClientForm({ name: "", email: "", gender: "female", birthday: "", trackCycle: false });
        fetchClients(); // Refresh the list
      }
    } catch (err) {
      setCreateError('Network error. Please try again.');
    } finally {
      setCreateLoading(false);
    }
  };

  // Archive or reactivate client via API
  const handleArchiveClient = async (userId: string) => {
    const client = clients.find(c => c.id === userId);
    if (client?.status === 'archived') {
      // Reactivate: set status back to active
      try {
        const res = await fetch(`/api/clients/${userId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'active' }),
        });
        if (res.ok) {
          fetchClients();
          setSelectedClient(null);
        }
      } catch (err) {
        console.error('Failed to reactivate client:', err);
      }
    } else {
      // Archive: set status to inactive (DELETE handler)
      try {
        const res = await fetch(`/api/clients/${userId}`, { method: 'DELETE' });
        if (res.ok) {
          fetchClients();
          setSelectedClient(null);
          setShowDeleteConfirm(false);
        }
      } catch (err) {
        console.error('Failed to archive client:', err);
      }
    }
  };

  // Resend invite email
  const handleResendInvite = async (userId: string) => {
    setResendingInvite(true);
    setResendSuccess(false);
    try {
      const res = await fetch(`/api/clients/${userId}`, { method: 'POST' });
      if (res.ok) {
        setResendSuccess(true);
        setTimeout(() => setResendSuccess(false), 5000);
        fetchClients(); // Refresh to update invite status
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to resend invite');
      }
    } catch (err) {
      console.error('Failed to resend invite:', err);
    } finally {
      setResendingInvite(false);
    }
  };

  // Get the client's setup link to copy/share directly (bypasses email delivery).
  const handleCopyInviteLink = async (userId: string) => {
    setCopyingLink(true);
    try {
      const res = await fetch(`/api/clients/${userId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linkOnly: true }),
      });
      const data = await res.json();
      if (res.ok && data.inviteUrl) {
        try {
          await navigator.clipboard.writeText(data.inviteUrl);
          setCopyLinkStatus('copied');
        } catch {
          // Clipboard blocked (e.g. non-secure context) — show the link so the
          // coach can copy it manually.
          setCopyLinkStatus('shown');
          window.prompt('Copy this one-time setup link and send it to your client:', data.inviteUrl);
        }
        setTimeout(() => setCopyLinkStatus('idle'), 5000);
      } else {
        alert(data.error || 'Failed to generate invite link');
      }
    } catch (err) {
      console.error('Failed to generate invite link:', err);
      alert('Failed to generate invite link');
    } finally {
      setCopyingLink(false);
    }
  };

  const selectedClientData = clients.find((c) => c.id === selectedClient);

  // ---- Create Week autosave ---------------------------------------------------------
  // A saved copy of the form that can be offered back to the coach (null = nothing to offer).
  const [autosavedPlan, setAutosavedPlan] = useState<WeekAutosave | null>(null);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<Date | null>(null);

  // Remove the saved copy (after saving/publishing, Cancel, or Discard).
  const clearWeekAutosave = () => {
    if (loggedInUserId && selectedClient) {
      try { window.localStorage.removeItem(weekAutosaveKey(loggedInUserId, selectedClient)); } catch { /* ignore */ }
    }
    setAutosavedPlan(null);
    setLastAutosavedAt(null);
  };

  // A half-built week belongs to ONE client. Switching clients must not carry the form
  // (or the "editing this draft" marker) over, otherwise publishing would delete one
  // client's draft and create the week for a different client.
  useEffect(() => {
    setEditingDraftId(null);
    setWeekPlan(blankWeekPlan(adminDistanceUnit));
    setSelectedWeekStart(null);
    setWeekDateWarning("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClient]);

  // When Create Week opens (or the client changes), look for a saved copy to offer.
  useEffect(() => {
    setLastAutosavedAt(null);
    if (clientTab !== 'create' || !selectedClient || !loggedInUserId) { setAutosavedPlan(null); return; }
    setAutosavedPlan(readWeekAutosave(weekAutosaveKey(loggedInUserId, selectedClient)));
  }, [clientTab, selectedClient, loggedInUserId]);

  // Save a copy of the form shortly after every change (debounced).
  useEffect(() => {
    if (clientTab !== 'create' || !selectedClient || !loggedInUserId) return;
    // A draft being edited must belong to THIS client, never a stale marker from another.
    if (editingDraftId && !selectedClientData?.weeks.some((w) => w.weekId === editingDraftId)) return;
    if (!weekPlanHasContent(weekPlan)) return;
    const key = weekAutosaveKey(loggedInUserId, selectedClient);
    const timer = setTimeout(() => {
      try {
        const entry: WeekAutosave = { v: 1, savedAt: new Date().toISOString(), editingDraftId, weekPlan };
        window.localStorage.setItem(key, JSON.stringify(entry));
        setLastAutosavedAt(new Date());
        // Keep the offered copy current, so if the form is wiped (e.g. the Create Week tab is
        // clicked again) the restore banner reflects what was just saved.
        setAutosavedPlan(entry);
      } catch { /* storage full or blocked: never interrupt the coach */ }
    }, 800);
    return () => clearTimeout(timer);
  }, [weekPlan, editingDraftId, clientTab, selectedClient, loggedInUserId, selectedClientData]);

  // Put the saved copy back into the form.
  const restoreWeekAutosave = () => {
    if (!autosavedPlan) return;
    const saved = autosavedPlan;
    const weeks = selectedClientData?.weeks || [];
    // Only keep "editing draft X" if that draft still exists, otherwise treat it as a new week.
    const draftStillThere = !!saved.editingDraftId && weeks.some((w) => w.weekId === saved.editingDraftId && w.status === 'draft');
    setWeekPlan(saved.weekPlan);
    setEditingDraftId(draftStillThere ? saved.editingDraftId : null);
    setSelectedWeekStart(mondayFromWeekLabel(saved.weekPlan.dateRange));
    const dup = weeks.find((w) => w.dateRange === saved.weekPlan.dateRange);
    setWeekDateWarning(dup && !(draftStillThere && dup.weekId === saved.editingDraftId)
      ? `A week already exists for ${saved.weekPlan.dateRange} (${dup.status}). You cannot create a duplicate. Go to ${dup.status === 'draft' ? 'Drafts' : 'Training & Logs'} to view or edit it.`
      : "");
    setAutosavedPlan(null);
  };

  // Helper: select a client and mark their workout comments as viewed (clears purple dot)
  const handleSelectClient = (clientId: string) => {
    setSelectedClient(clientId);
    setAdminWeekOffset(0);
    setClientTab("plan");
    // Reset AI suggestion state when switching clients
    setAiReasoning("");
    setAiError("");
    setAiCoachNotes("");
    setEditingWeek(false);
    setShowTemplatesView(false);
    setShowNotificationSettings(false);
    setShowChangelog(false);
    setShowExerciseLibrary(false);
    setShowGuide(false);
    setShowPackages(false);
    setShowMobileDashboard(false);
    setAdminStatsFilter("currentWeek");
    // Mark workout comments as viewed for this client (clears purple dot)
    if (clientsWithComments.has(clientId)) {
      setClientsWithComments(prev => { const next = new Set(prev); next.delete(clientId); return next; });
      fetch('/api/workout-comments/unread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientUserId: clientId }),
      }).catch(() => {});
    }
  };

  // Distance conversion helper - converts from sourceUnit to admin's preferred unit
  const convertDist = (value: number, sourceUnit?: "mi" | "km") => {
    const from = sourceUnit || "mi";
    const to = adminDistanceUnit;
    if (from === to) return +value.toFixed(2);
    if (from === "mi" && to === "km") return +(value * 1.60934).toFixed(2);
    if (from === "km" && to === "mi") return +(value / 1.60934).toFixed(2);
    return +value.toFixed(2);
  };
  const distUnitLabel = adminDistanceUnit === "km" ? "KM" : "Miles";
  const distUnitShort = adminDistanceUnit === "km" ? "km" : "mi";
  const isMileageWorkout = (workout: { type?: string }) => workout.type === 'run' || workout.type === 'walk';
  const formatProgrammedDistance = (workout: { type?: string; miles?: string | number | null; distanceUnit?: "mi" | "km" }) => {
    // Only show distance for run/walk workouts — other types (strength, cross, etc.) don't use mileage
    if (!isMileageWorkout(workout)) return '';
    if (workout.miles === null || workout.miles === undefined || workout.miles === '') return '';
    const value = Number(workout.miles);
    if (!Number.isFinite(value) || value <= 0) return '';
    if (workout.type === 'swimming') return `${value}m`;
    if (!isMileageWorkout(workout)) return '';
    return `${convertDist(value, workout.distanceUnit)}${distUnitShort}`;
  };
  const sumProgrammedMileage = (workouts: { type?: string; miles?: string | number | null; distanceUnit?: "mi" | "km" }[]) =>
    workouts.filter(isMileageWorkout).reduce((sum, workout) => {
      const value = Number(workout.miles);
      return sum + (Number.isFinite(value) && value > 0 ? convertDist(value, workout.distanceUnit) : 0);
    }, 0);

  // Pace conversion helpers
  const convertPace = (pace: string | null | undefined): string => {
    if (!pace) return '';
    
    // Helper to convert a single pace value (mm:ss)
    const convertSingle = (p: string, direction: 'toKm' | 'toMi'): string => {
      const match = p.match(/^(\d+):(\d+)$/);
      if (!match) return p;
      const totalSeconds = parseInt(match[1]) * 60 + parseInt(match[2]);
      const converted = direction === 'toKm' ? Math.round(totalSeconds / 1.60934) : Math.round(totalSeconds * 1.60934);
      const mins = Math.floor(converted / 60);
      const secs = converted % 60;
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    // Handle range paces like "7:00-7:30/mi" or "7:00-7:30/km"
    const rangeMatch = pace.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)\/(mi|km)$/);
    if (rangeMatch) {
      const [_, p1, p2, unit] = rangeMatch;
      if (adminDistanceUnit === 'km' && unit === 'mi') {
        return `${convertSingle(p1, 'toKm')}-${convertSingle(p2, 'toKm')}/km`;
      } else if (adminDistanceUnit === 'mi' && unit === 'km') {
        return `${convertSingle(p1, 'toMi')}-${convertSingle(p2, 'toMi')}/mi`;
      }
      return pace;
    }

    // Handle single pace with unit like "7:00/mi" or "5:00/km"
    const singleMatch = pace.match(/^(\d+:\d+)\/(mi|km)$/);
    if (singleMatch) {
      const [_, p, unit] = singleMatch;
      if (adminDistanceUnit === 'km' && unit === 'mi') {
        return `${convertSingle(p, 'toKm')}/km`;
      } else if (adminDistanceUnit === 'mi' && unit === 'km') {
        return `${convertSingle(p, 'toMi')}/mi`;
      }
      return pace;
    }

    // Handle pace without unit like "7:00" or "7:00-7:30" — assume it's in the admin's current unit already
    // Just append the unit label for display
    const bareRangeMatch = pace.match(/^(\d+:\d+)\s*[-–]\s*(\d+:\d+)$/);
    if (bareRangeMatch) {
      return `${pace}/${adminDistanceUnit}`;
    }
    const bareMatch = pace.match(/^(\d+:\d+)$/);
    if (bareMatch) {
      return `${pace}/${adminDistanceUnit}`;
    }

    return pace;
  };

  // Global date formatter that respects saved date format preference
  // Always uses named months so dates are never ambiguous
  const fmtDate = (dateStr: string | null | undefined, options?: { includeYear?: boolean }) => {
    if (!dateStr) return "—";
    const date = new Date(dateStr.includes('T') ? dateStr : dateStr + 'T00:00:00');
    if (isNaN(date.getTime())) return dateStr;
    const day = date.getDate();
    const year = date.getFullYear();
    const monthLong = date.toLocaleDateString('en-US', { month: 'long' });
    const monthShort = date.toLocaleDateString('en-US', { month: 'short' });
    const currentYear = new Date().getFullYear();
    const showYear = options?.includeYear || year !== currentYear;
    if (showYear) {
      // Full format: "June 23, 2026" or "23 June 2026"
      if (adminDateFormat === 'DD/MM/YYYY') return `${day} ${monthLong} ${year}`;
      return `${monthLong} ${day}, ${year}`;
    }
    // Short format (current year): "Jun 23" or "23 Jun"
    if (adminDateFormat === 'DD/MM/YYYY') return `${day} ${monthShort}`;
    return `${monthShort} ${day}`;
  };

  const fmtDateFull = (dateStr: string | null | undefined) => fmtDate(dateStr, { includeYear: true });

  const selectedClientWeeks = selectedClientData?.weeks || [];
  const publishedWeeks = selectedClientWeeks.filter(w => w.status === "published");
  const draftWeeks = selectedClientWeeks.filter(w => w.status === "draft").sort((a, b) => {
    const dateA = new Date(a.dateRange.split(' - ')[0] + ', ' + new Date().getFullYear());
    const dateB = new Date(b.dateRange.split(' - ')[0] + ', ' + new Date().getFullYear());
    return dateA.getTime() - dateB.getTime();
  });
  const allClientWorkouts = publishedWeeks.flatMap((w) => w.workouts);
  const completedWorkouts = allClientWorkouts.filter((w) => w.completed);
  const totalMilesCompleted = allClientWorkouts.filter(w => w.log && (w.type === 'run' || w.type === 'walk')).reduce((s, w) => s + convertDist(Number(w.log?.actualMiles) || convertDist(w.miles || 0, w.distanceUnit), "mi"), 0);
  const totalMilesProgrammed = allClientWorkouts.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + convertDist(w.miles || 0, w.distanceUnit), 0);
  const [adminMessages, setAdminMessages] = useState<{id: string; date: string; from: string; message: string; fromName?: string; fromAvatarUrl?: string | null}[]>([]);
  const [sendingAdminMessage, setSendingAdminMessage] = useState(false);
  const adminMessagesEndRef = useRef<HTMLDivElement>(null);

  // Workout comments state (declared here, useEffect placed after selectedWeek)
  const [workoutComments, setWorkoutComments] = useState<Record<string, {id: string; workoutId: string; userId: string; userName: string; message: string; createdAt: string; isCoach: boolean}[]>>({});
  const [commentInput, setCommentInput] = useState<Record<string, string>>({});
  const [sendingComment, setSendingComment] = useState<string | null>(null);
  const [unlinkingWorkout, setUnlinkingWorkout] = useState<string | null>(null);

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    adminMessagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [adminMessages]);

  // Detect scroll for sticky header condensed mode
  useEffect(() => {
    const el = mainContentRef.current;
    if (!el) return;
    const handleScroll = () => {
      setAdminHeaderScrolled(el.scrollTop > 120);
    };
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, [selectedClient]);
  // AI Coach handler
  const handleAiQuery = async (prompt: string) => {
    setAiLoading(true);
    setAiResponse(null);
    setAiPromptUsed(prompt);
    setAiFeedbackGiven(null);
    try {
      const res = await fetch('/api/ai-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          clientId: aiSelectedClient === 'all' ? null : aiSelectedClient,
          dataDepth: aiDataDepth,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setAiResponse(data.response);
        setAiProvider(data.provider || null);
      } else {
        const err = await res.json().catch(() => ({}));
        if (err.isRateLimit) {
          setAiResponse(null);
          setAiProvider('rate-limited');
        } else {
          setAiResponse(`Error: ${err.error || 'Something went wrong. Try again.'}`);
        }
      }
    } catch (err) {
      setAiResponse('Error: Failed to connect. Check your internet connection.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiFeedback = async (rating: 'up' | 'down') => {
    setAiFeedbackGiven(rating);
    try {
      await fetch('/api/ai-coach', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPromptUsed, response: aiResponse?.slice(0, 1000), rating, clientId: aiSelectedClient === 'all' ? null : aiSelectedClient }),
      });
    } catch (err) { /* silent */ }
  };

  const filteredClients = clients.filter(c => (clientFilter === "all" || c.status === clientFilter) && c.name.toLowerCase().includes(clientSearch.toLowerCase()));

  // Fetch messages when Messages tab is opened for a client
  useEffect(() => {
    if (selectedClient && clientTab === "messages") {
      const fetchMessages = async () => {
        try {
          const res = await fetch(`/api/messages?with_user_id=${selectedClient}`);
          if (res.ok) {
            const data = await res.json();
            setAdminMessages(data);
          }
        } catch (err) {
          console.error('Failed to fetch messages:', err);
        }
      };
      fetchMessages();
    }
  }, [selectedClient, clientTab]);

  const handleSendAdminMessage = async () => {
    if (!newMessage.trim() || !selectedClient) return;
    setSendingAdminMessage(true);
    try {
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toUserId: selectedClient, message: newMessage }),
      });
      if (res.ok) {
        const data = await res.json();
        setAdminMessages(prev => [...prev, {
          id: data.messageId,
          date: fmtDateFull(data.createdAt),
          from: 'crystal',
          message: newMessage.trim(),
          fromName: loggedInUser?.split(' ')[0] || 'Coach',
          fromAvatarUrl: adminAvatarUrl,
        }]);
        setNewMessage("");
        setShowMessageForm(false);
      }
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      setSendingAdminMessage(false);
    }
  };

  // Calendar-based week navigation for admin (same as client)
  const [adminWeekOffset, setAdminWeekOffset] = useState(0);
  const [adminMinOffset, setAdminMinOffset] = useState(0);
  const [adminMaxOffset, setAdminMaxOffset] = useState(0);

  const getAdminMondayForOffset = (offset: number) => {
    const today = new Date();
    const dayOfWeek = today.getDay();
    const thisMonday = new Date(today);
    thisMonday.setDate(today.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
    const targetMonday = new Date(thisMonday);
    targetMonday.setDate(thisMonday.getDate() + (offset * 7));
    return targetMonday;
  };

  const getAdminWeekLabel = (offset: number) => {
    const monday = getAdminMondayForOffset(offset);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${fmt(monday)} - ${fmt(sunday)}`;
  };

  const getAdminWeekPlan = (offset: number): WeekData | null => {
    const monday = getAdminMondayForOffset(offset);
    const mondayStr = monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const exact = publishedWeeks.find(w => w.dateRange.startsWith(mondayStr));
    if (exact) return exact;
    // Try day before (week might start on Sunday)
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() - 1);
    const sundayStr = sunday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return publishedWeeks.find(w => w.dateRange.startsWith(sundayStr)) || null;
  };

  const selectedWeek = getAdminWeekPlan(adminWeekOffset);

  // Fetch workout comments when viewed week changes
  useEffect(() => {
    if (!selectedWeek) return;
    const completedIds = [
      ...selectedWeek.workouts.filter(w => w.completed).map(w => w.id),
      ...(selectedWeek.clientWorkouts || []).filter(cw => cw.completed).map(cw => cw.id),
    ];
    if (completedIds.length === 0) return;
    const fetchComments = async () => {
      try {
        const res = await fetch(`/api/workout-comments?workout_ids=${completedIds.join(',')}`);
        if (res.ok) {
          const data = await res.json();
          setWorkoutComments(prev => ({ ...prev, ...data }));
        }
      } catch (err) { console.error('Failed to fetch workout comments:', err); }
    };
    fetchComments();
  }, [selectedWeek?.weekId]);

  const handleSendWorkoutComment = async (workoutId: string) => {
    const msg = commentInput[workoutId]?.trim();
    if (!msg) return;
    setSendingComment(workoutId);
    try {
      const res = await fetch('/api/workout-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workoutId, message: msg }),
      });
      if (res.ok) {
        const comment = await res.json();
        setWorkoutComments(prev => ({
          ...prev,
          [workoutId]: [...(prev[workoutId] || []), comment],
        }));
        setCommentInput(prev => ({ ...prev, [workoutId]: '' }));
      }
    } catch (err) { console.error('Failed to send comment:', err); }
    finally { setSendingComment(null); }
  };

  // Un-complete a programmed workout and clear any Strava match pointing at it,
  // so it can be edited/moved again. Used to fix mis-synced Strava activities
  // (e.g. one run showing "complete" on two workouts the same day).
  const handleUnlinkWorkout = async (workoutId: string) => {
    if (!window.confirm("Mark this workout as NOT done and unlink any Strava activity from it? The Strava run won't be deleted — it will reappear as an unmatched activity you can re-match or dismiss.")) return;
    setUnlinkingWorkout(workoutId);
    try {
      const res = await fetch('/api/workout-unlink', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workoutId }),
      });
      if (res.ok) {
        if (selectedClient) await fetchWeeks(selectedClient, false);
      } else {
        const data = await res.json().catch(() => ({}));
        window.alert(data.error || 'Failed to unlink workout.');
      }
    } catch (err) {
      console.error('Failed to unlink workout:', err);
      window.alert('Network error — workout not unlinked.');
    } finally {
      setUnlinkingWorkout(null);
    }
  };

  // Fetch weeks for a client from the API
  // resetIndex: if true, jump to current week. If false, keep current position.
  const fetchWeeks = useCallback(async (clientId: string, resetIndex = false) => {
    try {
      const res = await fetch(`/api/weeks?client_id=${clientId}`);
      if (res.ok) {
        const data = await res.json();
        const mapped: WeekData[] = data.map((w: any) => ({
          weekId: w.weekId,
          label: w.dateRange,
          dateRange: w.dateRange,
          focus: w.focus || '',
          coachMessage: w.coachMessage || '',
          status: w.status as "published" | "draft",
          clientWorkouts: (w.clientWorkouts || []).map((cw: any) => ({
            id: cw.id,
            day: cw.day,
            type: cw.type,
            trainingType: cw.trainingType || null,
            miles: cw.miles,
            notes: cw.notes,
            createdAt: cw.createdAt,
            isClientAdded: true as const,
            source: cw.source || 'manual',
            duration: cw.duration || null,
            averagePace: cw.averagePace || null,
            activityName: cw.activityName || null,
            avgHeartrate: cw.avgHeartrate || null,
            maxHeartrate: cw.maxHeartrate || null,
            completed: cw.completed || false,
            completedNotes: cw.completedNotes || null,
          })),
          workouts: (w.workouts || []).map((wo: any) => ({
            id: wo.id,
            day: wo.day || '',
            date: '',
            type: wo.type || 'run',
            trainingType: wo.trainingType || '',
            title: wo.title || '',
            miles: wo.miles,
            distanceUnit: wo.distanceUnit || 'mi',
            description: wo.description || '',
            paceTarget: wo.paceTarget || '',
            location: wo.location || '',
            coachNotes: wo.coachNotes || '',
            completed: wo.completed || false,
            stravaSynced: wo.stravaSynced || false,
            stravaActivityName: wo.stravaActivityName || null,
            structure: wo.structure || null,
            status: wo.status || undefined,
            skipReason: wo.skipReason || undefined,
            log: wo.log || undefined,
          })),
        }));
        // Update the client's weeks in state
        setClients(prev => prev.map(c => c.id === selectedClient ? { ...c, weeks: mapped } : c));
        
        // Calculate navigation bounds based on published plans
        if (resetIndex) {
          const today = new Date();
          const dayOfWeek = today.getDay();
          const thisMonday = new Date(today);
          thisMonday.setDate(today.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
          thisMonday.setHours(0, 0, 0, 0);

          // Calculate navigation bounds based on ALL weeks (published + draft)
          let earliest = 0;
          let latest = 0;
          
          for (const w of mapped) {
            const startStr = w.dateRange.split(' - ')[0];
            const weekMonday = new Date(startStr + ', ' + new Date().getFullYear());
            // Handle year boundary
            const monthDiff = weekMonday.getMonth() - today.getMonth();
            if (monthDiff > 6) weekMonday.setFullYear(weekMonday.getFullYear() - 1);
            if (monthDiff < -6) weekMonday.setFullYear(weekMonday.getFullYear() + 1);
            weekMonday.setHours(0, 0, 0, 0);
            const diffDays = Math.round((weekMonday.getTime() - thisMonday.getTime()) / (1000 * 60 * 60 * 24));
            const offset = Math.round(diffDays / 7);
            if (offset < earliest) earliest = offset;
            if (offset > latest) latest = offset;
          }
          
          setAdminMinOffset(earliest);
          setAdminMaxOffset(latest);
          setAdminWeekOffset(0); // Always start on current week
        }
      }
    } catch (err) {
      console.error('Failed to fetch weeks:', err);
    }
  }, [selectedClient]);

  // Active plan for the selected client
  const [activePlan, setActivePlan] = useState<{ id: string; startDate: string; endDate: string; goal: string; packageName?: string | null; owed: number; paid: number; status: string; programTemplateId?: string | null; raceDate?: string | null; billingMode?: string } | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [clientRecurringDays, setClientRecurringDays] = useState<number[]>([]);
  const [clientSessionDates, setClientSessionDates] = useState<string[]>([]); // actual scheduled session dates (YYYY-MM-DD)
  // Full in-person session objects for the selected client (so Training & Logs can show time/location per day)
  const [clientSessions, setClientSessions] = useState<{ id: string; scheduled_at: string; duration_minutes: number; location: string | null; session_type: string | null; status: string }[]>([]);

  // Edit Week: the day a workout is shown under. While editing, a workout the
  // coach has just moved appears under its NEW day (before saving).
  const effectiveDay = (w: { id: string; day: string }) => (editingWeek && editedWorkouts[w.id]?.day) || w.day;

  // Edit Week: is this weekday a scheduled in-person session day for the week on
  // screen? (per_session / hybrid clients only.) Mirrors the day-card logic in
  // Training & Logs. Workouts can't be moved onto or off of these days.
  const adminDayHasScheduledSession = (dayName: string): boolean => {
    const mode = activePlan?.billingMode;
    if (mode !== 'per_session' && mode !== 'hybrid') return false;
    const weekStart = getAdminMondayForOffset(adminWeekOffset);
    const idx = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].indexOf(dayName);
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + idx);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
    const weekHasSessionDates = clientSessionDates.some(ds => { const x = new Date(ds + 'T00:00:00'); return x >= weekStart && x < weekEnd; });
    const dayNameToIndex: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 };
    return weekHasSessionDates ? clientSessionDates.includes(iso) : clientRecurringDays.includes(dayNameToIndex[dayName]);
  };

  // Edit Week move rules, shared by the "Move to another day" button and drag and
  // drop so the two can never disagree. (The server enforces the same rules.)
  // Why can't this workout be moved at all? null = it can.
  const workoutMoveLockedReason = (w: { day: string; stravaSynced?: boolean }): string | null => {
    if (w.stravaSynced) return 'Matched to a Strava activity, so it can\u2019t be moved.';
    if (adminDayHasScheduledSession(w.day)) return 'In-person session day. Reschedule the session from the Sessions tab instead.';
    return null;
  };
  // Why can't a workout be moved ONTO this day? null = it can.
  const dayDropBlockedReason = (dayName: string): string | null =>
    adminDayHasScheduledSession(dayName) ? `${dayName} has an in-person session scheduled. Pick a different day, or reschedule the session from the Sessions tab.` : null;

  // Small message toast for Training & Logs actions (a drag and drop, saving a week as a template).
  const [flashNotice, setFlashNotice] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  // Stable callback so the Toast's 4-second auto-dismiss timer isn't reset by re-renders.
  const dismissFlashNotice = useCallback(() => setFlashNotice(null), []);

  // Drag and drop in Edit Week: stage the move exactly like the button does
  // (it is only saved when the coach clicks Save Changes).
  const handleCoachDragMove = async (workoutId: string, _workoutType: 'programmed' | 'client', fromDay: string, toDay: string): Promise<boolean> => {
    const w = selectedWeek?.workouts.find(x => x.id === workoutId);
    if (!w || fromDay === toDay) return false;
    const reason = workoutMoveLockedReason(w) || dayDropBlockedReason(toDay);
    if (reason) {
      setFlashNotice({ message: reason, type: 'error' });
      return false;
    }
    updateEditedWorkout(workoutId, 'day', toDay);
    setFlashNotice({ message: `Moved to ${toDay}. Click Save Changes to keep it.`, type: 'success' });
    return true;
  };

  // ---- Save an already-saved week as a template ---------------------------------------
  // (Create Week's own "Save as Template" only works while the week is still being drafted.)
  const [showWeekTemplateBox, setShowWeekTemplateBox] = useState(false);
  const [weekTemplateName, setWeekTemplateName] = useState("");
  const [weekTemplateCategory, setWeekTemplateCategory] = useState("");
  const [savingWeekTemplate, setSavingWeekTemplate] = useState(false);

  const openWeekTemplateBox = () => {
    if (!selectedWeek) return;
    const firstName = (selectedClientData?.name || "").split(" ")[0];
    setWeekTemplateName(`${firstName ? firstName + " " : ""}${selectedWeek.dateRange}`.trim());
    setWeekTemplateCategory("");
    setShowWeekTemplateBox(true);
  };

  const closeWeekTemplateBox = () => {
    setShowWeekTemplateBox(false);
    setWeekTemplateName("");
    setWeekTemplateCategory("");
  };

  // The box is about ONE week of ONE client; close it when the coach navigates elsewhere.
  useEffect(() => {
    setShowWeekTemplateBox(false);
  }, [selectedWeek?.weekId, selectedClient]);

  const handleSaveWeekAsTemplate = async () => {
    if (!selectedWeek || !weekTemplateName.trim() || savingWeekTemplate) return;
    setSavingWeekTemplate(true);
    try {
      const res = await fetch('/api/templates/from-week', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekId: selectedWeek.weekId,
          name: weekTemplateName.trim(),
          category: weekTemplateCategory.trim() || null,
          // Super admin "view as coach": the template goes to the viewed coach's account.
          ...(superAdminTargetOrgId ? { org: superAdminTargetOrgId } : {}),
          ...(superAdminTargetCoachId ? { coach: superAdminTargetCoachId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFlashNotice({ message: data.error || 'The template could not be saved. Please try again.', type: 'error' });
        return;
      }
      const savedName = weekTemplateName.trim();
      closeWeekTemplateBox();
      fetchTemplates();
      setFlashNotice({ message: `Saved as template "${savedName}". Find it under Templates.`, type: 'success' });
    } catch {
      setFlashNotice({ message: 'Network error. The template was not saved.', type: 'error' });
    } finally {
      setSavingWeekTemplate(false);
    }
  };
  const [clientSessionSummary, setClientSessionSummary] = useState<{ remaining: number; upcoming: number; scheduleText: string; totalPaid: number; totalOwed: number } | null>(null);

  // Reusable: refresh active plan + session data for a client
  const refreshActivePlanAndSessions = useCallback((clientDbId: string) => {
      setLoadingPlan(true);
      fetch(`/api/plans?client_id=${clientDbId}`)
        .then(res => res.ok ? res.json() : [])
        .then((plans: any[]) => {
          const active = plans.find((p: any) => p.status === 'active');
          if (active) {
            setActivePlan({
              id: active.id,
              startDate: active.start_date,
              endDate: active.end_date,
              goal: active.goal || '',
              packageName: active.package_name || null,
              owed: parseFloat(active.owed) || 0,
              paid: parseFloat(active.paid) || 0,
              status: active.status,
              programTemplateId: active.program_template_id || null,
              raceDate: active.race_date || null,
              billingMode: active.billing_mode || 'programming_only',
            });
          } else {
            setActivePlan(null);
          }
        })
        .catch(() => setActivePlan(null))
        .finally(() => setLoadingPlan(false));

      const DAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const fmtTime12 = (t: string) => { const [h, m] = t.slice(0, 5).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 || 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}`; };
      fetch(`/api/recurring-schedules?client_id=${clientDbId}`)
        .then(res => res.ok ? res.json() : [])
        .then((schedules: any[]) => {
          const activeSchedule = schedules.find((s: any) => s.active);
          if (activeSchedule) {
            setClientRecurringDays(activeSchedule.days_of_week || []);
            let scheduleText = '';
            if (activeSchedule.day_times) {
              scheduleText = (activeSchedule.days_of_week || []).map((d: number) => `${DAY_ABBR[d]} ${fmtTime12(activeSchedule.day_times[String(d)] || activeSchedule.time_of_day)}`).join(', ');
            } else {
              scheduleText = `${(activeSchedule.days_of_week || []).map((d: number) => DAY_ABBR[d]).join(', ')} @ ${fmtTime12(activeSchedule.time_of_day)}`;
            }
            setClientSessionSummary(prev => ({ remaining: prev?.remaining ?? 0, upcoming: prev?.upcoming ?? 0, scheduleText, totalPaid: prev?.totalPaid ?? 0, totalOwed: prev?.totalOwed ?? 0 }));
          } else {
            setClientRecurringDays([]);
            setClientSessionSummary(prev => prev ? { ...prev, scheduleText: '' } : null);
          }
        })
        .catch(() => setClientRecurringDays([]));

      fetch(`/api/sessions?client_id=${clientDbId}`)
        .then(res => res.ok ? res.json() : [])
        .then((sessions: any[]) => {
          // Keep the full scheduled-session objects so Training & Logs can show each
          // in-person day's time and location (for any week, not just future ones).
          const scheduledSessions = sessions.filter((s: any) => s.status === 'scheduled');
          setClientSessions(scheduledSessions.map((s: any) => ({ id: s.id, scheduled_at: s.scheduled_at, duration_minutes: s.duration_minutes, location: s.location, session_type: s.session_type, status: s.status })));
          // A still-'scheduled' session counts as upcoming/active until the coach marks it,
          // even if its time has passed (overdue) — matches the Sessions tab + dashboard widget.
          const upcomingSessions = scheduledSessions;
          const dates = scheduledSessions
            .map((s: any) => {
              const match = s.scheduled_at.match(/^(\d{4}-\d{2}-\d{2})/);
              return match ? match[1] : null;
            })
            .filter(Boolean);
          setClientSessionDates(dates);
          setClientSessionSummary(prev => ({ remaining: prev?.remaining ?? 0, upcoming: upcomingSessions.length, scheduleText: prev?.scheduleText ?? '', totalPaid: prev?.totalPaid ?? 0, totalOwed: prev?.totalOwed ?? 0 }));
        })
        .catch(() => { setClientSessionDates([]); setClientSessions([]); });

      fetch(`/api/session-packages?client_id=${clientDbId}`)
        .then(res => res.ok ? res.json() : null)
        .then((data: any) => {
          if (data) {
            const totalPaid = (data.packages || []).reduce((sum: number, p: any) => sum + (parseFloat(p.amount_paid) || 0), 0);
            const totalOwed = (data.packages || []).reduce((sum: number, p: any) => sum + (parseFloat(p.amount_owed ?? p.amount_paid) || 0), 0);
            setClientSessionSummary(prev => ({ remaining: data.sessionsRemaining ?? 0, upcoming: prev?.upcoming ?? 0, scheduleText: prev?.scheduleText ?? '', totalPaid, totalOwed }));
          }
        })
        .catch(() => {});
  }, []);

  // Load weeks and active plan once when a client is first selected
  const [weeksLoadedFor, setWeeksLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!selectedClient || weeksLoadedFor === selectedClient) return;
    const client = clients.find(c => c.id === selectedClient);
    if (client && client.clientId) {
      setWeeksLoadedFor(selectedClient);
      fetchWeeks(client.clientId, true);
      refreshActivePlanAndSessions(client.clientId);
    }
  }, [selectedClient, clients.length, weeksLoadedFor, clients, refreshActivePlanAndSessions]);

  // Auto-populate weekPlan from program template when a week date range is selected
  useEffect(() => {
    if (clientTab !== 'create' || editingDraftId) return;
    if (!activePlan?.programTemplateId) return;
    if (!weekPlan.dateRange) return; // Wait until a date range is picked
    const prog = programTemplates.find(p => p.id === activePlan.programTemplateId);
    if (!prog || !prog.data.weeks) return;

    // Calculate which program week based on the SELECTED week's start date (not today)
    const raceDate = activePlan.raceDate || activePlan.endDate;
    const raceDateObj = new Date(raceDate + 'T00:00:00');
    // Parse the selected week's start date from the dateRange (e.g. "Jul 27 - Aug 2")
    const weekStartStr = weekPlan.dateRange.split(' - ')[0];
    const selectedWeekDate = new Date(weekStartStr + ', ' + new Date().getFullYear());
    selectedWeekDate.setHours(0, 0, 0, 0);
    // If the parsed date is in the past relative to current month, it might be next year
    if (selectedWeekDate.getTime() < new Date().getTime() - 180 * 24 * 60 * 60 * 1000) {
      selectedWeekDate.setFullYear(selectedWeekDate.getFullYear() + 1);
    }

    const weeksOut = Math.max(0, Math.ceil((raceDateObj.getTime() - selectedWeekDate.getTime()) / (7 * 24 * 60 * 60 * 1000)));
    const currentWeekNumber = Math.max(1, Math.min(prog.data.totalWeeks, prog.data.totalWeeks - weeksOut + 1));

    // Find this week in the program
    const programWeek = prog.data.weeks.find((w: any) => w.weekNumber === currentWeekNumber);
    if (!programWeek || !programWeek.days) return;

    // Check if weekPlan is still in blank/default state (don't overwrite if user already has data)
    const isBlank = weekPlan.days.every(d => d.workouts.every(wo => !wo.type));
    if (!isBlank) return;

    // Auto-fill from program week
    const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const mappedDays = dayNames.map(dayName => {
      const progDay = programWeek.days.find((d: any) => d.day === dayName);
      if (!progDay || !progDay.workouts || progDay.workouts.length === 0) {
        return { day: dayName, workouts: [{ type: "rest", trainingType: "Rest", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] };
      }
      return {
        day: dayName,
        workouts: progDay.workouts.map((wo: any) => {
          // Convert only run/walk distance when the program unit differs. Swimming
          // is entered in meters, and non-distance workouts may contain legacy values.
          let miles = wo.miles || "";
          let distUnit = wo.distanceUnit || "mi";
          if ((wo.type === 'run' || wo.type === 'walk') && miles && distUnit !== adminDistanceUnit) {
            const val = parseFloat(miles);
            if (!isNaN(val) && val > 0) {
              if (distUnit === "mi" && adminDistanceUnit === "km") {
                miles = (val * 1.60934).toFixed(1).replace(/\.0$/, '');
              } else if (distUnit === "km" && adminDistanceUnit === "mi") {
                miles = (val / 1.60934).toFixed(1).replace(/\.0$/, '');
              }
            }
            distUnit = adminDistanceUnit;
          }
          return {
            type: wo.type || "",
            trainingType: wo.trainingType || "",
            title: wo.title || "",
            miles,
            description: wo.description || "",
            paceTarget: wo.paceTarget || "",
            location: wo.location || "",
            coachNotes: wo.coachNotes || "",
            distanceUnit: wo.type === 'swimming' ? undefined : distUnit,
            ...(wo.structure ? { structure: wo.structure } : {}),
            ...(wo.crossTrainingStructure ? { crossTrainingStructure: wo.crossTrainingStructure } : {}),
          };
        }),
      };
    });

    setWeekPlan(prev => ({
      ...prev,
      focus: programWeek.label || '',
      // Merge the program's workouts onto each day while preserving the sessionType
      // that selectWeek already set from the client's schedule. Then reconcile:
      // a rest day scheduled in-person becomes remote + flagged as a conflict.
      days: mappedDays.map(md => {
        const prevDay = prev.days.find(d => d.day === md.day);
        return reconcileRestInPerson({
          ...md,
          sessionType: prevDay?.sessionType ?? 'remote',
        });
      }),
    }));
  }, [clientTab, activePlan?.programTemplateId, programTemplates.length, weekPlan.dateRange]);

  // Reset active plan when switching clients
  useEffect(() => {
    if (!selectedClient) {
      setActivePlan(null);
      setWeeksLoadedFor(null);
    }
  }, [selectedClient]);

  // Plan-period stats filter
  const [adminStatsFilter, setAdminStatsFilter] = useState<"currentWeek" | "currentPlan" | "allTime">("currentWeek");

  // Filter workouts by active plan date range for "Current Plan" stats
  const planFilteredWorkouts = (() => {
    if (!activePlan || !activePlan.startDate || !activePlan.endDate) return allClientWorkouts;
    const planStart = new Date(activePlan.startDate + 'T00:00:00');
    const planEnd = new Date(activePlan.endDate + 'T00:00:00');
    planStart.setHours(0, 0, 0, 0);
    planEnd.setHours(23, 59, 59, 999);
    const planWeeks = publishedWeeks.filter(w => {
      const startStr = w.dateRange.split(' - ')[0];
      const weekMonday = new Date(startStr + ', ' + new Date().getFullYear());
      if (weekMonday > new Date(new Date().getFullYear(), 11, 31)) {
        weekMonday.setFullYear(weekMonday.getFullYear() - 1);
      }
      weekMonday.setHours(0, 0, 0, 0);
      return weekMonday >= planStart && weekMonday <= planEnd;
    });
    return planWeeks.flatMap((w) => w.workouts);
  })();

  // Current week workouts (uses selectedWeek which is based on adminWeekOffset)
  const currentWeekWorkouts = selectedWeek ? selectedWeek.workouts : [];

  // Client-added workout miles (for stats)
  const allClientAddedMiles = publishedWeeks.flatMap(w => w.clientWorkouts || []).filter(cw => cw.type === 'run' || cw.type === 'walk').reduce((s, cw) => s + convertDist(cw.miles || 0, 'mi'), 0);
  const planClientAddedMiles = (() => {
    if (!activePlan || !activePlan.startDate || !activePlan.endDate) return allClientAddedMiles;
    const planStart = new Date(activePlan.startDate + 'T00:00:00');
    const planEnd = new Date(activePlan.endDate + 'T00:00:00');
    planStart.setHours(0, 0, 0, 0);
    planEnd.setHours(23, 59, 59, 999);
    const planWeeks = publishedWeeks.filter(w => {
      const startStr = w.dateRange.split(' - ')[0];
      const weekMonday = new Date(startStr + ', ' + new Date().getFullYear());
      if (weekMonday > new Date(new Date().getFullYear(), 11, 31)) weekMonday.setFullYear(weekMonday.getFullYear() - 1);
      weekMonday.setHours(0, 0, 0, 0);
      return weekMonday >= planStart && weekMonday <= planEnd;
    });
    return planWeeks.flatMap(w => w.clientWorkouts || []).filter(cw => cw.type === 'run' || cw.type === 'walk').reduce((s, cw) => s + convertDist(cw.miles || 0, 'mi'), 0);
  })();
  const currentWeekClientMiles = selectedWeek ? (selectedWeek.clientWorkouts || []).filter(cw => cw.type === 'run' || cw.type === 'walk').reduce((s, cw) => s + convertDist(cw.miles || 0, 'mi'), 0) : 0;

  const displayWorkouts = adminStatsFilter === "currentWeek" ? currentWeekWorkouts.filter(w => w.type !== "rest") : adminStatsFilter === "currentPlan" ? planFilteredWorkouts.filter(w => w.type !== "rest") : allClientWorkouts.filter(w => w.type !== "rest");
  const displayMarked = displayWorkouts.filter((w) => w.completed && w.status !== "skipped");
  const displayComplete = displayWorkouts.filter(w => w.status === "complete" || (w.completed && !w.status));
  const displayPartial = displayWorkouts.filter(w => w.status === "partial");
  const displayMilesCompleted = displayComplete.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + convertDist(Number(w.log?.actualMiles) || convertDist(w.miles || 0, w.distanceUnit), "mi"), 0) + displayPartial.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + convertDist(Number(w.log?.actualMiles) || 0, "mi"), 0) + (adminStatsFilter === "currentWeek" ? currentWeekClientMiles : adminStatsFilter === "currentPlan" ? planClientAddedMiles : allClientAddedMiles);
  const displayMilesProgrammed = displayWorkouts.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + (w.miles != null && w.miles > 0 ? convertDist(w.miles, w.distanceUnit) : 0), 0);
  const displayAvgRpe = (() => { const withRpe = displayMarked.filter(w => w.log?.rpe); if (withRpe.length === 0) return "—"; return (withRpe.reduce((a, w) => a + Number(w.log!.rpe), 0) / withRpe.length).toFixed(1); })();
  const displayCompletion = displayWorkouts.length > 0 ? Math.round(((displayComplete.length * 1 + displayPartial.length * 0.5) / displayWorkouts.length) * 100) : 0;

  // Save a new week plan (draft or published)
  const handleSaveWeek = async (publishStatus: "draft" | "published") => {
    if (savingWeek) return;

    const client = clients.find(c => c.id === selectedClient);
    if (!client || !client.clientId) {
      alert("Error: No client record found. Please refresh and try again.");
      return;
    }

    // Validate active plan exists
    if (!activePlan) {
      alert("Cannot create a week without an active plan. Go to Account tab to create a plan first.");
      return;
    }

    // Validate week date range falls within plan dates — SKIP for per_session
    // clients (no fixed program period; they can create weeks for any dates).
    if (activePlan.billingMode !== 'per_session' && weekPlan.dateRange && activePlan.startDate && activePlan.endDate) {
      const planStart = new Date(activePlan.startDate + 'T00:00:00');
      const planEnd = new Date(activePlan.endDate + 'T00:00:00');
      // Allow 1 day buffer for timezone differences
      planStart.setHours(0, 0, 0, 0);
      planEnd.setHours(23, 59, 59, 999);
      // The label has no year ("Jan 4 - Jan 10"), so take the year from the plan. Reading it as
      // "this year" rejected every January+ week of a plan that crosses New Year.
      const resolvedWeek = resolveWeekRangeNearPlan(weekPlan.dateRange, planStart, planEnd);
      const weekStart = resolvedWeek ? resolvedWeek.start : new Date(NaN);
      const weekEnd = resolvedWeek ? resolvedWeek.end : new Date(NaN);
      if (resolvedWeek && (weekStart < planStart || weekEnd > planEnd)) {
        const fmt = (d: Date) => { const dy = d.getDate(); const m = d.toLocaleDateString('en-US', { month: 'long' }); const y = d.getFullYear(); return adminDateFormat === 'DD/MM/YYYY' ? `${dy} ${m} ${y}` : `${m} ${dy}, ${y}`; };
        alert(`This week (${weekPlan.dateRange}) falls outside the active plan dates (${fmt(planStart)} – ${fmt(planEnd)}). Please select a week within the plan period, or update the plan dates in the Account tab.`);
        return;
      }
    }

    // Validate mandatory fields for types with subtypes
    for (const day of weekPlan.days) {
      for (const w of day.workouts) {
        if (w.type === 'run' || w.type === 'walk') {
          if (!w.trainingType) {
            alert(`${day.day}: ${w.type === 'run' ? 'Run' : 'Walk'} type requires a subtype to be selected.`);
            return;
          }
          // Allow runs without miles if they have a time-based structure (e.g. "30 min easy")
          const hasStructure = !!(w as any).structure && ((w as any).structure.warmUp || ((w as any).structure.blocks && (w as any).structure.blocks.length > 0 && (w as any).structure.blocks.some((b: any) => b.work?.value)) || (w as any).structure.coolDown);
          if (!w.miles && !hasStructure) {
            alert(`${day.day}: ${w.type === 'run' ? 'Run' : 'Walk'} type requires distance (miles/km) to be entered, or a structured workout with time intervals.`);
            return;
          }
        }
        if (w.type === 'swimming') {
          if (!w.trainingType) {
            alert(`${day.day}: Swimming requires a subtype to be selected.`);
            return;
          }
          if (!w.miles || Number(w.miles) <= 0) {
            alert(`${day.day}: Swimming requires a distance in meters.`);
            return;
          }
        }
        if (w.type === 'stretching' && !w.trainingType) {
          alert(`${day.day}: Stretching type requires a subtype to be selected (Foam Roll, Stretching, or Yoga).`);
          return;
        }
      }
    }

    const workouts = weekPlan.days.flatMap((day) => 
      day.workouts.map((w) => ({
        day: day.day,
        type: w.type,
        trainingType: w.trainingType || null,
        title: w.title || null,
        miles: (w.type === 'run' || w.type === 'walk' || w.type === 'swimming') ? (w.miles || null) : null,
        description: w.description || null,
        paceTarget: w.paceTarget || null,
        location: w.location || null,
        coachNotes: w.coachNotes || null,
        distanceUnit: w.distanceUnit || 'mi',
        structure: (w as any).crossTrainingStructure || (w as any).structure || null,
        // A rest day can never be in-person, regardless of billing mode or schedule.
        sessionType: w.type === 'rest'
          ? 'remote'
          : (activePlan?.billingMode === 'per_session'
              ? ((() => { const dMap: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 }; return clientRecurringDays.includes(dMap[day.day]) ? 'in_person' : 'remote'; })())
              : (activePlan?.billingMode === 'hybrid' ? day.sessionType : 'remote')),
      }))
    );

    setSavingWeek(true);
    try {
      // If editing an existing draft, delete the old one first
      if (editingDraftId) {
        const deleteRes = await fetch(`/api/weeks/${editingDraftId}`, { method: 'DELETE' });
        if (!deleteRes.ok) {
          const deleteError = await deleteRes.json().catch(() => ({}));
          throw new Error(deleteError.error || 'The existing draft could not be replaced.');
        }
      }

      const res = await fetch('/api/weeks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: client.clientId,
          dateRange: weekPlan.dateRange,
          focus: weekPlan.focus,
          coachMessage: weekPlan.coachMessage,
          status: publishStatus,
          workouts,
        }),
      });
      if (res.ok) {
        // The week is saved on the server now, so the local autosave copy is no longer needed.
        clearWeekAutosave();
        // Reset form
        setWeekPlan({
          dateRange: "", focus: "", coachMessage: "",
          days: [
            { day: "Monday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Tuesday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Wednesday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Thursday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Friday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Saturday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
            { day: "Sunday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] },
          ],
        });
        setSelectedWeekStart(null);
        setEditingDraftId(null);
        setWeekDateWarning("");
        // Refresh weeks
        fetchWeeks(client.clientId);
        if (publishStatus === "published") {
          // Navigate to the published week's offset so it's immediately visible
          // Same year problem as above: pick the year that puts the week closest to today.
          const publishedMonday = weekStartNearest(weekPlan.dateRange) || new Date();
          publishedMonday.setHours(0, 0, 0, 0);
          const today = new Date();
          const dayOfWeek = today.getDay();
          const thisMonday = new Date(today);
          thisMonday.setDate(today.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
          thisMonday.setHours(0, 0, 0, 0);
          const diffDays = Math.round((publishedMonday.getTime() - thisMonday.getTime()) / (1000 * 60 * 60 * 24));
          const targetOffset = Math.round(diffDays / 7);
          setAdminWeekOffset(targetOffset);
          // Expand bounds if needed
          setAdminMinOffset(prev => Math.min(prev, targetOffset));
          setAdminMaxOffset(prev => Math.max(prev, targetOffset));
        }
        setClientTab(publishStatus === "draft" ? "drafts" : "plan");
      } else {
        const errorData = await res.json().catch(() => ({}));
        alert(errorData.error || 'The week could not be saved. Please try again.');
      }
    } catch (err) {
      console.error('Failed to save week:', err);
      alert(err instanceof Error ? err.message : 'The week could not be saved. Please try again.');
    } finally {
      setSavingWeek(false);
    }
  };

  // Publish/unpublish a week via API
  const publishWeek = async (weekId: string) => {
    try {
      const res = await fetch(`/api/weeks/${weekId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'published' }),
      });
      if (res.ok) {
        const client = clients.find(c => c.id === selectedClient);
        if (client && client.clientId) {
          await fetchWeeks(client.clientId);
        }
      }
    } catch (err) {
      console.error('Failed to publish week:', err);
    }
  };

  const unpublishWeek = async (weekId: string) => {
    try {
      const res = await fetch(`/api/weeks/${weekId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'draft' }),
      });
      if (res.ok) {
        const client = clients.find(c => c.id === selectedClient);
        if (client && client.clientId) fetchWeeks(client.clientId);
      }
    } catch (err) {
      console.error('Failed to unpublish week:', err);
    }
  };

  // Enter edit mode: populate editedWorkouts from current week data
  const enterEditMode = () => {
    if (!selectedWeek) return;
    const workoutEdits: Record<string, { type: string; trainingType: string; miles: string; title: string; description: string; paceTarget: string; location: string; coachNotes: string; day?: string }> = {};
    const unitEdits: Record<string, "mi" | "km"> = {};
    const crossStructEdits: Record<string, CrossTrainingStructure> = {};
    const runStructEdits: Record<string, WorkoutStructure> = {};
    setMovingWorkoutId(null);
    setAddedWorkouts([]);
    setRemovedWorkoutIds([]);
    for (const w of selectedWeek.workouts) {
      workoutEdits[w.id] = {
        day: w.day,
        type: w.type,
        trainingType: w.trainingType || '',
        miles: w.miles?.toString() || '',
        title: w.title || '',
        description: w.description || '',
        paceTarget: w.paceTarget || '',
        location: w.location || '',
        coachNotes: w.coachNotes || '',
      };
      unitEdits[w.id] = w.distanceUnit || 'mi';
      // Extract cross-training structure from the workout's structure field
      if ((w.type === 'cross' || w.type === 'strength' || w.type === 'hiit' || w.type === 'stretching') && (w as any).structure?.exercises) {
        crossStructEdits[w.id] = (w as any).structure;
      }
      // Extract run structure from the workout's structure field
      if (w.type === 'run' && (w as any).structure?.blocks) {
        runStructEdits[w.id] = (w as any).structure;
      }
    }
    setEditedWorkouts(workoutEdits);
    setEditDistanceUnits(unitEdits);
    setEditCrossTrainingStructures(crossStructEdits);
    setEditRunStructures(runStructEdits);
    setEditedCoachMessage(selectedWeek.coachMessage || '');
    setEditingWeek(true);
  };

  // Edit Week: add a blank workout card to a day. Nothing is saved (and nothing changes for the
  // client) until the coach clicks "Save Changes". Cancel throws it away.
  const addWorkoutRow = (day: string) => {
    const id = `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setAddedWorkouts(prev => [...prev, { id, day }]);
    setEditedWorkouts(prev => ({ ...prev, [id]: { day, type: '', trainingType: '', miles: '', title: '', description: '', paceTarget: '', location: '', coachNotes: '' } }));
    setEditDistanceUnits(prev => ({ ...prev, [id]: adminDistanceUnit === 'km' ? 'km' : 'mi' }));
  };
  const discardAddedRow = (id: string) => {
    setAddedWorkouts(prev => prev.filter(a => a.id !== id));
    setEditedWorkouts(prev => { const next = { ...prev }; delete next[id]; return next; });
    setEditCrossTrainingStructures(prev => { const next = { ...prev }; delete next[id]; return next; });
    setEditRunStructures(prev => { const next = { ...prev }; delete next[id]; return next; });
  };
  // Why can't this workout be removed? null = it can. Same protections as moving it: a workout
  // matched to a Strava activity or sitting on an in-person session day is left alone.
  const workoutRemoveLockedReason = (w: { day: string; stravaSynced?: boolean }): string | null => {
    if (w.stravaSynced) return 'Matched to a Strava activity, so it can\u2019t be removed.';
    if (adminDayHasScheduledSession(w.day)) return 'In-person session day. Reschedule the session from the Sessions tab instead.';
    return null;
  };
  // Mark an existing workout for removal (or undo that). The delete happens on "Save Changes".
  const toggleRemoveWorkout = (id: string) => {
    setRemovedWorkoutIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };
  const updateEditedWorkout = (workoutId: string, field: string, value: string) => {
    setEditedWorkouts(prev => ({
      ...prev,
      [workoutId]: { ...prev[workoutId], [field]: value },
    }));
  };

  // Save all edited workout changes
  const handleSaveEditedWeek = async () => {
    if (!selectedWeek) return;
    // Validate miles for run/walk types
    for (const w of selectedWeek.workouts) {
      if (removedWorkoutIds.includes(w.id)) continue;
      const edited = editedWorkouts[w.id];
      if (!edited) continue;
      if ((edited.type === 'run' || edited.type === 'walk') && edited.miles && !/^\d+(\.\d{1,2})?$/.test(edited.miles)) {
        alert(`${w.day}: Distance must be a number with up to 2 decimal places (e.g. 4.34).`);
        return;
      }
      if (edited.type === 'swimming' && (!edited.trainingType || !edited.miles || Number(edited.miles) <= 0)) {
        alert(`${w.day}: Swimming requires a subtype and a distance in meters.`);
        return;
      }
    }
    for (const a of addedWorkouts) {
      const edited = editedWorkouts[a.id];
      const addedDay = edited?.day || a.day;
      if (!edited || !edited.type) {
        alert(`${addedDay}: Choose a workout type for the workout you added, or click Discard on it.`);
        return;
      }
      if ((edited.type === 'run' || edited.type === 'walk') && !edited.trainingType) {
        alert(`${addedDay}: ${edited.type === 'run' ? 'Run' : 'Walk'} type requires a subtype to be selected.`);
        return;
      }
      if ((edited.type === 'run' || edited.type === 'walk') && edited.miles && !/^\d+(\.\d{1,2})?$/.test(edited.miles)) {
        alert(`${addedDay}: Distance must be a number with up to 2 decimal places (e.g. 4.34).`);
        return;
      }
      if (edited.type === 'swimming' && (!edited.trainingType || !edited.miles || Number(edited.miles) <= 0)) {
        alert(`${addedDay}: Swimming requires a subtype and a distance in meters.`);
        return;
      }
    }
    setSavingEdit(true);
    try {
      // Update the week's coach message
      const weekResponse = await fetch(`/api/weeks/${selectedWeek.weekId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coachMessage: editedCoachMessage }),
      });
      if (!weekResponse.ok) {
        const errorData = await weekResponse.json().catch(() => ({}));
        throw new Error(errorData.error || 'The coach message could not be saved.');
      }

      // Update each workout
      const promises = selectedWeek.workouts.map((w) => {
        if (removedWorkoutIds.includes(w.id)) return Promise.resolve();
        const edited = editedWorkouts[w.id];
        if (!edited) return Promise.resolve();
        const crossStruct = editCrossTrainingStructures[w.id] || null;
        const runStruct = editRunStructures[w.id] || null;
        return fetch(`/api/workouts/${w.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: edited.type,
            trainingType: edited.type === 'rest' ? 'Rest' : edited.trainingType,
            miles: edited.miles || null,
            title: edited.title || null,
            description: edited.description || null,
            paceTarget: edited.paceTarget || null,
            location: edited.location || null,
            coachNotes: edited.coachNotes || null,
            distanceUnit: editDistanceUnits[w.id] || 'mi',
            structure: (edited.type === 'cross' || edited.type === 'strength' || edited.type === 'hiit' || edited.type === 'stretching') && crossStruct ? crossStruct : edited.type === 'run' && runStruct ? runStruct : undefined,
            // Only send the day when the coach actually moved this workout, so
            // untouched workouts never trigger the move rules on the server.
            ...(edited.day && edited.day !== w.day ? { day: edited.day } : {}),
          }),
        });
      });
      const responses = await Promise.all(promises);
      const failedResponse = responses.find((response) => response && !response.ok);
      if (failedResponse) {
        const errorData = await failedResponse.json().catch(() => ({}));
        throw new Error(errorData.error || 'One of the workouts could not be saved.');
      }
      // Remove the workouts the coach marked for removal.
      if (removedWorkoutIds.length > 0) {
        const deleteResponses = await Promise.all(removedWorkoutIds.map((id) => fetch(`/api/workouts/${id}`, { method: 'DELETE' })));
        if (deleteResponses.some((response) => !response.ok)) {
          throw new Error('A workout could not be removed. Please try again.');
        }
      }
      // Create the workouts the coach added.
      if (addedWorkouts.length > 0) {
        const createResponses = await Promise.all(addedWorkouts.map((a, idx) => {
          const edited = editedWorkouts[a.id];
          const crossStruct = editCrossTrainingStructures[a.id] || null;
          const runStruct = editRunStructures[a.id] || null;
          return fetch('/api/workouts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              weekId: selectedWeek.weekId,
              day: edited.day || a.day,
              type: edited.type,
              trainingType: edited.type === 'rest' ? 'Rest' : edited.trainingType,
              miles: edited.miles || null,
              title: edited.title || null,
              description: edited.description || null,
              paceTarget: edited.paceTarget || null,
              location: edited.location || null,
              coachNotes: edited.coachNotes || null,
              distanceUnit: editDistanceUnits[a.id] || 'mi',
              structure: (edited.type === 'cross' || edited.type === 'strength' || edited.type === 'hiit' || edited.type === 'stretching') && crossStruct ? crossStruct : edited.type === 'run' && runStruct ? runStruct : undefined,
              sortOrder: 99 + idx,
            }),
          });
        }));
        const failedCreate = createResponses.find((response) => !response.ok);
        if (failedCreate) {
          const errorData = await failedCreate.json().catch(() => ({}));
          throw new Error(errorData.error || 'A new workout could not be saved.');
        }
      }

      // Refresh weeks and exit edit mode
      const client = clients.find(c => c.id === selectedClient);
      if (client && client.clientId) {
        await fetchWeeks(client.clientId);
      }
      setEditingWeek(false);
      setEditedWorkouts({});
      setEditCrossTrainingStructures({});
      setEditRunStructures({});
      setAddedWorkouts([]);
      setRemovedWorkoutIds([]);
    } catch (err) {
      console.error('Failed to save week edits:', err);
      alert(err instanceof Error ? err.message : 'The week changes could not be saved. Please try again.');
    } finally {
      setSavingEdit(false);
    }
  };

  // Edit a draft: populate the Create Week form with draft data and switch to create tab
  const handleEditDraft = (week: WeekData) => {
    setEditingDraftId(week.weekId);
    setWeekPlan({
      dateRange: week.dateRange,
      focus: week.focus,
      coachMessage: week.coachMessage,
      days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((dayName) => {
        const dayWorkouts = week.workouts.filter(w => w.day === dayName);
        if (dayWorkouts.length === 0) {
          return { day: dayName, sessionType: 'remote' as const, sessionConflict: false, workouts: [{ type: 'rest', trainingType: 'Rest', title: '', miles: '', description: '', paceTarget: '', location: '', coachNotes: '', distanceUnit: 'mi' }] };
        }
        const anyInPerson = dayWorkouts.some(w => (w as any).sessionType === 'in_person');
        const allRest = dayWorkouts.every(w => (w.type || 'rest') === 'rest');
        return {
          day: dayName,
          // Preserve stored in-person marking, but never on a rest day (defensive).
          sessionType: (anyInPerson && !allRest ? 'in_person' : 'remote') as 'remote' | 'in_person',
          sessionConflict: anyInPerson && allRest,
          workouts: dayWorkouts.map(w => ({
            type: w.type || 'rest',
            trainingType: w.trainingType || '',
            title: w.title || '',
            miles: w.miles?.toString() || '',
            description: w.description || '',
            paceTarget: w.paceTarget || '',
            location: w.location || '',
            coachNotes: w.coachNotes || '',
            distanceUnit: (w as any).distanceUnit || 'mi',
            structure: (w as any).structure || undefined,
            crossTrainingStructure: w.type === 'cross' && (w as any).structure ? (w as any).structure : undefined,
          })),
        };
      }),
    });
    setClientTab('create');
    setTimeout(() => createWeekRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  };

  // Delete a draft week
  const handleDeleteDraft = async (weekId: string) => {
    if (!confirm('Are you sure you want to delete this draft week? This cannot be undone.')) return;
    setDeletingWeekId(weekId);
    try {
      const res = await fetch(`/api/weeks/${weekId}`, { method: 'DELETE' });
      if (res.ok) {
        // Optimistically remove from local state immediately
        setClients(prev => prev.map(c => c.id === selectedClient ? { ...c, weeks: c.weeks.filter(w => w.weekId !== weekId) } : c));
        // Then re-fetch to ensure server consistency
        const client = clients.find(c => c.id === selectedClient);
        if (client && client.clientId) {
          await fetchWeeks(client.clientId);
        }
      } else {
        const data = await res.json();
        alert(`Failed to delete draft: ${data.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Failed to delete week:', err);
    } finally {
      setDeletingWeekId(null);
    }
  };

  const getTrainingTypeLabel = (tt: string) => {
    switch (tt) {
      case "ClosePace": return "Close to Race Pace";
      case "Easy": return "Easy Run";
      case "Fartlek": return "Fartlek";
      case "Hills": return "Hill Repeats";
      case "Intervals": return "Intervals (Run/Walk)";
      case "LongRun": return "Long Run";
      case "Progressive": return "Progressive";
      case "RacePace": return "Race Pace";
      case "Recovery": return "Recovery Run";
      case "SpeedRoad": return "Speed Workout - Road";
      case "SpeedTrack": return "Speed Workout - Track";
      case "Tempo": return "Tempo Runs";
      case "Threshold": return "Threshold Runs";
      case "TimeTrial": return "Time Trial";
      case "Trail": return "Trail";
      case "Treadmill": return "Treadmill";
      case "WalkRecovery": return "Walk Recovery";
      case "WalkPower": return "Walk Power";
      case "Stretching": return "Stretching";
      case "FoamRoll": return "Foam Roll";
      case "Yoga": return "Yoga";
      case "DynamicWarmUp": return "Dynamic Warm-Up";
      case "JointMobility": return "Joint Mobility";
      case "CrossTraining": return "Cross Training";
      case "OrangeTheory": return "Cross Training";
      case "Rest": return "Rest";
      // Strength subtypes
      case "UpperBody": return "Upper Body";
      case "LowerBody": return "Lower Body";
      case "FullBody": return "Full Body";
      case "Core": return "Core";
      case "OlympicLifts": return "Olympic Lifts";
      case "Powerlifting": return "Powerlifting";
      // HIIT subtypes
      case "AMRAP": return "AMRAP";
      case "EMOM": return "EMOM";
      case "Tabata": return "Tabata";
      case "Circuit": return "Circuit";
      // Swimming subtypes
      case "Endurance": return "Endurance";
      case "Sprint": return "Sprint";
      case "Drills": return "Drills";
      case "OpenWater": return "Open Water";
      case "SwimRecovery": return "Recovery";
      default: return tt;
    }
  };

  const getTypeBadge = (type: string) => {
    switch (type) {
      case "run": return "bg-accent/20 text-accent";
      case "cross": return "bg-gold/20 text-gold";
      case "rest": return "bg-green-500/20 text-green-400";
      case "walk": return "bg-blue-500/20 text-blue-400";
      case "cycling": return "bg-cyan-500/20 text-cyan-400";
      case "stretching": return "bg-teal-500/20 text-teal-400";
      case "strength": return "bg-rose-500/20 text-rose-400";
      case "hiit": return "bg-orange-500/20 text-orange-400";
      case "swimming": return "bg-indigo-500/20 text-indigo-400";
      default: return "bg-gray-500/20 text-gray-400";
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case "cross": return "Cross Training";
      case "cycling": return "Cycling";
      case "hiit": return "HIIT/CrossFit";
      case "rest": return "Rest";
      case "run": return "Run";
      case "strength": return "Strength";
      case "stretching": return "Stretching / Mobility";
      case "swimming": return "Swimming";
      case "walk": return "Walk";
      default: return type;
    }
  };

  const getTrainingTypeBadge = (tt: string) => {
    switch (tt) {
      case "SpeedRoad":
      case "SpeedTrack":
        return "bg-red-500/20 text-red-400 border-red-500/30";
      case "Tempo":
      case "Threshold":
        return "bg-orange-500/20 text-orange-400 border-orange-500/30";
      case "LongRun":
      case "Easy":
      case "Recovery":
      case "Treadmill":
      case "Progressive":
      case "Trail":
        return "bg-blue-500/20 text-blue-400 border-blue-500/30";
      case "Hills":
        return "bg-yellow-500/20 text-yellow-400 border-yellow-500/30";
      case "RacePace":
      case "ClosePace":
        return "bg-green-500/20 text-green-300 border-green-500/30";
      case "Intervals":
        return "bg-cyan-500/20 text-cyan-400 border-cyan-500/30";
      case "TimeTrial":
      case "Fartlek":
        return "bg-red-500/20 text-red-300 border-red-500/30";
      case "WalkRecovery":
      case "WalkPower":
        return "bg-blue-500/20 text-blue-300 border-blue-500/30";
      case "Stretching":
      case "FoamRoll":
      case "Yoga":
      case "DynamicWarmUp":
      case "JointMobility":
        return "bg-teal-500/20 text-teal-400 border-teal-500/30";
      case "CrossTraining":
        return "bg-gold/20 text-gold border-gold/30";
      // Strength subtypes
      case "UpperBody":
      case "LowerBody":
      case "FullBody":
      case "Core":
      case "OlympicLifts":
      case "Powerlifting":
        return "bg-rose-500/20 text-rose-400 border-rose-500/30";
      // HIIT subtypes
      case "AMRAP":
      case "EMOM":
      case "Tabata":
      case "Circuit":
        return "bg-orange-500/20 text-orange-400 border-orange-500/30";
      // Swimming subtypes
      case "Endurance":
      case "Sprint":
      case "Drills":
      case "OpenWater":
      case "SwimRecovery":
        return "bg-indigo-500/20 text-indigo-400 border-indigo-500/30";
      default:
        return "bg-gray-500/20 text-gray-400 border-gray-500/30";
    }
  };

  return (
    <div className="min-h-screen bg-primary md:flex">
      {/* Super Admin Impersonation Banner */}
      {isSuperAdminViewing && (
        <div className="fixed top-0 left-0 right-0 z-[999] bg-red-600 text-white px-4 py-2.5 flex items-center justify-center gap-3 shadow-lg">
          <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <span className="text-sm font-bold whitespace-nowrap">SUPER ADMIN VIEW</span>
          <span className="hidden md:inline text-xs opacity-90">— You are viewing {(isSuperAdminViewing && superAdminTargetCoachName) ? `${superAdminTargetCoachName}'s` : "this"} account as a super admin. Any messages sent, workouts edited, or changes made WILL be visible to the coach and their clients.</span>
          <span className="md:hidden text-xs opacity-90 truncate">Viewing {(isSuperAdminViewing && superAdminTargetCoachName) ? superAdminTargetCoachName : "this coach"}</span>
          <button
            onClick={() => {
              clientsRequestIdRef.current += 1;
              pendingRequestsRequestIdRef.current += 1;
              upcomingSessionsRequestIdRef.current += 1;
              setIsSuperAdminViewing(false);
              setSuperAdminTargetOrgId(null);
              setSuperAdminTargetCoachId(null);
              setSuperAdminTargetCoachName(null);
              setSuperAdminTargetCoachAvatar(null);
              sessionStorage.removeItem('superadmin_viewing');
              sessionStorage.removeItem('superadmin_target_org');
              sessionStorage.removeItem('superadmin_target_coach');
            }}
            title="Stop viewing as this coach and return to your own account"
            className="ml-4 text-xs bg-white/20 hover:bg-white/30 px-3 py-1 rounded-full font-medium transition-colors flex-shrink-0 whitespace-nowrap"
          >
            Exit Coach View
          </button>
        </div>
      )}
      {/* LEFT SIDEBAR - Client List (full screen on mobile, sidebar on desktop) */}
      <aside data-sidebar className={`${selectedClient || showNotificationSettings || showTemplatesView || showChangelog || showManageCoaches || showApplications || showExerciseLibrary || showGuide || showPackages || showMobileDashboard ? "hidden md:flex" : "flex"} w-full md:w-72 bg-secondary/50 md:border-r border-white/10 flex-col h-screen md:sticky md:top-0 z-20 ${isSuperAdminViewing ? "md:pt-10" : ""}`}>
        <div className="p-4 border-b border-white/10">
          <div className="flex items-center gap-3 mb-3 relative">
            {/* Mobile: coach photo */}
            <div className="md:hidden w-14 h-14 rounded-full overflow-hidden bg-secondary flex items-center justify-center flex-shrink-0">
              {adminAvatarUrl ? (
                <img src={adminAvatarUrl} alt={loggedInUser || 'Coach'} className="w-14 h-14 rounded-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                <svg className="w-14 h-14" viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/></svg>
              )}
            </div>
            {/* Desktop: coach photo replacing pistol logo */}
            <button onClick={() => setShowAdminMenu(!showAdminMenu)} className="hidden md:flex items-center gap-3 flex-1 hover:bg-white/5 transition-all cursor-pointer text-left rounded-lg px-2 py-1.5 border border-white/10 hover:border-white/20">
              <div className="w-10 h-10 rounded-full overflow-hidden bg-secondary flex items-center justify-center flex-shrink-0">
                {(isSuperAdminViewing && superAdminTargetCoachAvatar || adminAvatarUrl) ? (
                  <img src={(isSuperAdminViewing && superAdminTargetCoachAvatar) || adminAvatarUrl!} alt={(isSuperAdminViewing && superAdminTargetCoachName) || loggedInUser || 'Coach'} className="w-10 h-10 rounded-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <svg className="w-10 h-10" viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/></svg>
                )}
              </div>
              <div className="flex-1 text-left">
                <p className="text-white font-heading text-sm uppercase">Coach Admin</p>
                <p className="text-gold text-xs">{(isSuperAdminViewing && superAdminTargetCoachName) ? superAdminTargetCoachName : (loggedInUser || "Loading...")}</p>
              </div>
              <svg className={`w-4 h-4 text-gray-400 transition-transform ${showAdminMenu ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
              {showNewUpdatesBadge && <span className="absolute top-2 right-2 w-2 h-2 bg-accent rounded-full"></span>}
            </button>
            {/* Desktop-only dropdown — absolute to not affect flex layout */}
            <div className="hidden md:block absolute left-0 right-0 top-full z-50">
              {showAdminMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowAdminMenu(false)} />
                  <div className="absolute left-0 top-2 bg-secondary border border-white/10 rounded-xl shadow-xl z-50 py-1.5 min-w-[220px] overflow-hidden">
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(true); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowNewUpdatesBadge(false); setShowAdminMenu(false); localStorage.setItem("changelog_last_seen", "2026-08-23T15:00:00Z"); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                      What&apos;s New
                      {showNewUpdatesBadge && <span className="bg-accent text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ml-auto">NEW</span>}
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(true); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
                      Templates
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowApplications(true); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                      Applications
                      {pendingApplicationCount > 0 && <span className="bg-accent text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ml-auto">{pendingApplicationCount}</span>}
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(true); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                      Packages
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(true); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                      Exercise Library
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(true); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-accent hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                      Coach Guide
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(true); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                      Account Preferences
                    </button>
                    {myCoachLevel !== 'coach' && (
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(true); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-gray-400 hover:text-white">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                      Manage Coaches
                    </button>
                    )}
                    {isSuperAdmin && !isSuperAdminViewing && (
                    <a href="/super-admin" target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-purple-400 hover:text-purple-300">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                      Super Admin
                    </a>
                    )}
                    <div className="border-t border-white/10 mt-1 pt-1">
                      <AccountSwitcher current="coach" variant="admin" impersonating={isSuperAdminViewing} impersonatedCoachIsDual={superAdminTargetHasClientAccount} />
                      <a href="/auth/signout" className="w-full flex items-center gap-2.5 text-xs py-2 px-3 hover:bg-white/5 transition-colors text-red-400 hover:text-red-300">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                        Logout
                      </a>
                    </div>
                  </div>
                </>
              )}
            </div>
            {/* Mobile-only text */}
            <div className="flex-1 md:hidden">
              <p className="text-white font-heading text-sm uppercase">Coach Admin</p>
              <p className="text-gold text-xs">{loggedInUser || "Loading..."}</p>
            </div>
            {/* Mobile-only gear menu button (top-right) */}
            <div className="relative md:hidden">
              <button onClick={() => setShowAdminMenu(!showAdminMenu)} className="flex items-center gap-1 text-gray-400 hover:text-white transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                <svg className={`w-3 h-3 transition-transform ${showAdminMenu ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                {showNewUpdatesBadge && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-accent rounded-full border border-secondary"></span>}
              </button>
              {showAdminMenu && (
                <>
                  <div className="fixed inset-0 z-40 bg-black/30" onClick={() => setShowAdminMenu(false)} />
                  <div className="fixed left-4 right-4 top-20 bg-secondary border border-white/10 rounded-xl shadow-2xl z-50 py-2 overflow-hidden">
                    <p className="text-gray-500 text-[10px] font-heading uppercase tracking-wider px-4 pb-2 border-b border-white/5 mb-1">Settings</p>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(true); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowNewUpdatesBadge(false); setShowAdminMenu(false); localStorage.setItem("changelog_last_seen", "2026-08-23T15:00:00Z"); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                      What&apos;s New
                      {showNewUpdatesBadge && <span className="bg-accent text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ml-auto">NEW</span>}
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(true); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
                      Templates
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowApplications(true); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                      Applications
                      {pendingApplicationCount > 0 && <span className="bg-accent text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ml-auto">{pendingApplicationCount}</span>}
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(true); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                      Packages
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(true); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                      Exercise Library
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(true); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-accent active:bg-white/10">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                      Coach Guide
                    </button>
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(true); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                      Account Preferences
                    </button>
                    {myCoachLevel !== 'coach' && (
                    <button onClick={() => { setSelectedClient(null); setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(true); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); setShowAdminMenu(false); }} className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-gray-300 active:bg-white/10">
                      <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                      Manage Coaches
                    </button>
                    )}
                    {isSuperAdmin && (
                    <a href="/super-admin" target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-purple-400 active:bg-white/10">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                      Super Admin
                    </a>
                    )}
                    <div className="border-t border-white/10 mt-1 pt-1">
                      <AccountSwitcher current="coach" variant="admin" mobile impersonating={isSuperAdminViewing} impersonatedCoachIsDual={superAdminTargetHasClientAccount} />
                      <a href="/auth/signout" className="w-full flex items-center gap-3 text-sm py-3 px-4 hover:bg-white/5 transition-colors text-red-400 active:bg-white/10">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                        Logout
                      </a>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
          <input type="text" value={clientSearch} onChange={(e) => setClientSearch(e.target.value)} placeholder="Search clients..." className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent mb-2" />
          <div className="flex gap-1 mb-2">
            {[{ key: "active", label: "Active" }, { key: "archived", label: "Archived" }, { key: "all", label: "All" }].map((f) => (
              <button key={f.key} onClick={() => setClientFilter(f.key as "active" | "archived" | "all")} className={`px-2 py-1 rounded text-xs transition-colors flex-1 ${clientFilter === f.key ? "bg-accent/20 text-accent" : "text-gray-500 hover:text-white"}`}>{f.label}</button>
            ))}
          </div>
          <button onClick={() => setShowCreateClient(!showCreateClient)} className="w-full bg-accent hover:bg-orange-700 text-white text-xs font-bold py-2 rounded-lg transition-colors">+ New Client</button>
          {/* Mobile Dashboard button */}
          <button onClick={() => setShowMobileDashboard(true)} className="w-full mt-2 bg-secondary border border-white/10 hover:border-accent/30 text-gray-300 hover:text-white text-xs font-bold py-2 rounded-lg transition-colors md:hidden flex items-center justify-center gap-2">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" /></svg>
            Dashboard
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {/* Primary clients (this coach is the default) */}
          {(() => {
            const primaryClients = filteredClients.filter(c => c.coaches.some(cc => cc.coachId === loggedInUserId && cc.isDefault));
            const secondaryClients = filteredClients.filter(c => c.coaches.some(cc => cc.coachId === loggedInUserId && !cc.isDefault));
            const otherClients = filteredClients.filter(c => !c.coaches.some(cc => cc.coachId === loggedInUserId));
            const showSecondary = allCoaches.length > 1 && (secondaryClients.length > 0 || otherClients.length > 0);
            const hideOtherClients = myAccessLevel === 'own_clients' || myCoachLevel === 'coach';
            // When there's only 1 coach, include EVERY client this coach can see
            // in "My Clients" — clients assigned to them (default OR non-default)
            // plus unassigned clients — since there's no one else to manage them.
            // (Previously a non-default assignment with only one coach fell into
            //  no section at all and vanished from the sidebar.)
            const effectivePrimaryClients = allCoaches.length <= 1 
              ? [...primaryClients, ...secondaryClients, ...otherClients]
              : primaryClients;
            return (
              <>
                {effectivePrimaryClients.length > 0 && (
                  <div className="px-4 py-1.5 bg-primary/30 border-b border-white/5">
                    <p className="text-gold text-[10px] font-heading uppercase tracking-wider">My Clients ({effectivePrimaryClients.length})</p>
                  </div>
                )}
                {effectivePrimaryClients.map((client) => {
            const isSelected = selectedClient === client.id;
            return (
              <button key={client.id} onClick={() => { handleSelectClient(client.id); }} className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-all border-b border-white/5 ${isSelected ? "bg-accent/10 border-l-2 border-l-accent" : "hover:bg-white/5"}`}>
                <div className="w-8 h-8 rounded-full flex-shrink-0 overflow-hidden bg-secondary flex items-center justify-center">
                  {(client.avatarUrl || client.stravaProfileUrl) ? (
                    <img src={(client.avatarUrl || client.stravaProfileUrl)!} alt={client.name} className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'block'); }} />
                  ) : null}
                  {client.gender === "female" ? (
                    <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#4a3060"/><circle cx="18" cy="13" r="6" fill="#d4a0c0"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#d4a0c0"/><circle cx="18" cy="13" r="4.5" fill="#f0d0e0"/><path d="M13.5 10c0 0 1-3 4.5-3s4.5 3 4.5 3" stroke="#4a3060" strokeWidth="1.5" fill="none"/></svg>
                  ) : (
                    <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/><path d="M12 11h12v2c0 1-2 2-6 2s-6-1-6-2v-2z" fill="#2d4a5a" opacity="0.5"/></svg>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-white text-xs font-medium truncate">{client.name}</p>
                    {client.stravaConnected && <svg className="w-3 h-3 text-orange-500 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg>}
                  </div>
                  <p className="text-gray-300 text-xs truncate">
                    {client.inviteStatus !== "accepted" 
                      ? <span className={client.inviteStatus === "pending" ? "text-blue-400" : "text-red-400"}>{client.inviteStatus === "pending" ? "Invite pending" : "Invite expired"}</span>
                      : client.goal 
                        ? client.goal 
                        : client.hasActivePlan
                          ? <span className="text-green-400">Active plan</span>
                          : <span className="text-yellow-400">No active plan</span>
                    }
                  </p>
                </div>
                <div className="text-right flex-shrink-0">
                  {clientsWithComments.has(client.id) && (
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-500 inline-block mb-0.5" title="New workout comment" />
                  )}
                  {unreadByClient[client.id] > 0 && (
                    <span className="bg-accent text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center mb-0.5">{unreadByClient[client.id]}</span>
                  )}
                </div>
              </button>
            );
          })}
                {showSecondary && secondaryClients.length > 0 && (
                  <>
                    <div className="px-4 py-1.5 bg-primary/30 border-b border-white/5 mt-1">
                      <p className="text-purple-400 text-[10px] font-heading uppercase tracking-wider">Secondary Coach ({secondaryClients.length})</p>
                    </div>
                    {secondaryClients.map((client) => {
                      const isSelected = selectedClient === client.id;
                      return (
                        <button key={client.id} onClick={() => { handleSelectClient(client.id); }} className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-all border-b border-white/5 ${isSelected ? "bg-accent/10 border-l-2 border-l-accent" : "hover:bg-white/5"}`}>
                          <div className="w-8 h-8 rounded-full flex-shrink-0 overflow-hidden bg-secondary flex items-center justify-center">
                            {(client.avatarUrl || client.stravaProfileUrl) ? (
                              <img src={(client.avatarUrl || client.stravaProfileUrl)!} alt={client.name} className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'block'); }} />
                            ) : null}
                            {client.gender === "female" ? (
                              <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#4a3060"/><circle cx="18" cy="13" r="6" fill="#d4a0c0"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#d4a0c0"/><circle cx="18" cy="13" r="4.5" fill="#f0d0e0"/><path d="M13.5 10c0 0 1-3 4.5-3s4.5 3 4.5 3" stroke="#4a3060" strokeWidth="1.5" fill="none"/></svg>
                            ) : (
                              <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/><path d="M12 11h12v2c0 1-2 2-6 2s-6-1-6-2v-2z" fill="#2d4a5a" opacity="0.5"/></svg>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-white text-xs font-medium truncate">{client.name}</p>
                              {client.stravaConnected && <svg className="w-3 h-3 text-orange-500 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg>}
                            </div>
                            <p className="text-gray-300 text-xs truncate">
                              {client.status === "archived"
                                ? <span className="text-gray-500">Archived</span>
                                : client.inviteStatus !== "accepted" 
                                ? <span className={client.inviteStatus === "pending" ? "text-blue-400" : "text-red-400"}>{client.inviteStatus === "pending" ? "Invite pending" : "Invite expired"}</span>
                                : client.goal ? client.goal : client.hasActivePlan ? <span className="text-green-400">Active plan</span> : <span className="text-yellow-400">No active plan</span>
                              }
                            </p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            {clientsWithComments.has(client.id) && (
                              <span className="w-2.5 h-2.5 rounded-full bg-purple-500 inline-block mb-0.5" title="New workout comment" />
                            )}
                            {unreadByClient[client.id] > 0 && (
                              <span className="bg-accent text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center mb-0.5">{unreadByClient[client.id]}</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </>
                )}
                {showSecondary && !hideOtherClients && otherClients.length > 0 && (
                  <>
                    <div className="px-4 py-1.5 bg-primary/30 border-b border-white/5 mt-1">
                      <p className="text-gray-500 text-[10px] font-heading uppercase tracking-wider">Other Clients ({otherClients.length})</p>
                    </div>
                    {otherClients.map((client) => {
                      const isSelected = selectedClient === client.id;
                      return (
                        <button key={client.id} onClick={() => { handleSelectClient(client.id); }} className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-all border-b border-white/5 opacity-60 ${isSelected ? "bg-accent/10 border-l-2 border-l-accent opacity-100" : "hover:bg-white/5"}`}>
                          <div className="w-8 h-8 rounded-full flex-shrink-0 overflow-hidden bg-secondary flex items-center justify-center">
                            {(client.avatarUrl || client.stravaProfileUrl) ? (
                              <img src={(client.avatarUrl || client.stravaProfileUrl)!} alt={client.name} className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'block'); }} />
                            ) : null}
                            {client.gender === "female" ? (
                              <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#4a3060"/><circle cx="18" cy="13" r="6" fill="#d4a0c0"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#d4a0c0"/><circle cx="18" cy="13" r="4.5" fill="#f0d0e0"/><path d="M13.5 10c0 0 1-3 4.5-3s4.5 3 4.5 3" stroke="#4a3060" strokeWidth="1.5" fill="none"/></svg>
                            ) : (
                              <svg className={`w-8 h-8 ${(client.avatarUrl || client.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/><path d="M12 11h12v2c0 1-2 2-6 2s-6-1-6-2v-2z" fill="#2d4a5a" opacity="0.5"/></svg>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-white text-xs font-medium truncate">{client.name}</p>
                              {client.stravaConnected && <svg className="w-3 h-3 text-orange-500 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg>}
                            </div>
                            <p className="text-gray-300 text-xs truncate">
                              {client.status === "archived"
                                ? <span className="text-gray-500">Archived</span>
                                : client.inviteStatus !== "accepted" 
                                ? <span className={client.inviteStatus === "pending" ? "text-blue-400" : "text-red-400"}>{client.inviteStatus === "pending" ? "Invite pending" : "Invite expired"}</span>
                                : client.goal ? client.goal : client.hasActivePlan ? <span className="text-green-400">Active plan</span> : <span className="text-yellow-400">No active plan</span>
                              }
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </>
                )}
              </>
            );
          })()}
        </div>
        {/* Theme + Feedback — bottom of sidebar, pill buttons side by side */}
        <div className="p-3 border-t border-white/10 hidden md:flex items-center gap-2">
          <button onClick={() => adminSetTheme(adminTheme === "dark" ? "light" : "dark")} className="flex items-center gap-2 px-3 py-2 rounded-full shadow-lg bg-primary/50 border border-white/10 hover:border-accent/30 transition-all text-white text-sm font-medium" title={adminTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
            {adminTheme === "dark" ? (
              <svg className="w-4 h-4 text-yellow-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
            ) : (
              <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
            )}
            {adminTheme === "dark" ? "Light" : "Dark"}
          </button>
        </div>
      </aside>

      {/* Mobile-only floating theme toggle — bottom-left, mirrors Feedback button style */}
      <button
        onClick={() => adminSetTheme(adminTheme === "dark" ? "light" : "dark")}
        className="fixed bottom-4 left-4 z-40 md:hidden flex items-center gap-2 px-3 py-2 rounded-full shadow-lg bg-secondary border border-white/10 hover:bg-primary transition-all text-white text-sm font-medium"
        title={adminTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      >
        {adminTheme === "dark" ? (
          <svg className="w-4 h-4 text-yellow-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
        ) : (
          <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
        )}
        {adminTheme === "dark" ? "Light" : "Dark"}
      </button>

      {/* MAIN CONTENT (full screen on mobile when client selected) */}
      <main className={`${!selectedClient && !showNotificationSettings && !showTemplatesView && !showChangelog && !showManageCoaches && !showApplications && !showExerciseLibrary && !showGuide && !showPackages && !showMobileDashboard ? "hidden md:block" : "block"} flex-1 ${isSuperAdminViewing ? "pt-10" : ""} ${selectedClient ? 'h-screen overflow-hidden' : `overflow-y-auto pb-20 ${(showNotificationSettings || showTemplatesView || showChangelog || showManageCoaches || showApplications || showExerciseLibrary || showGuide || showPackages || showMobileDashboard) ? 'h-screen' : 'min-h-screen'}`}`}>
        {/* Back to Dashboard Button */}
        {selectedClient && (
          <button onClick={() => setSelectedClient(null)} className="flex items-center gap-2 px-4 py-3 text-gray-400 hover:text-white border-b border-white/10 w-full bg-secondary/30 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            <span className="text-sm">Back to Dashboard</span>
          </button>
        )}
        {/* Mobile back button for settings views */}
        {!selectedClient && (showNotificationSettings || showTemplatesView || showChangelog || showManageCoaches || showApplications || showExerciseLibrary || showGuide || showMobileDashboard) && (
          <button onClick={() => { setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowMobileDashboard(false); }} className="sticky top-0 z-30 flex items-center gap-2 px-4 py-3 text-gray-400 hover:text-white border-b border-white/10 w-full bg-secondary/95 backdrop-blur transition-colors md:hidden">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            <span className="text-sm">Back to Clients</span>
          </button>
        )}
        {/* Desktop back button for coach-dropdown views (Templates, Changelog, Manage Coaches,
            Account Preferences, Exercise Library, Coach Guide) — mirrors the client "Back to
            Dashboard" button so these views aren't a dead end on desktop. */}
        {!selectedClient && (showNotificationSettings || showTemplatesView || showChangelog || showManageCoaches || showApplications || showExerciseLibrary || showGuide || showPackages) && (
          <button onClick={() => { setShowNotificationSettings(false); setShowTemplatesView(false); setShowChangelog(false); setShowManageCoaches(false); setShowApplications(false); setShowExerciseLibrary(false); setShowGuide(false); setShowPackages(false); }} className="hidden md:flex sticky top-0 z-30 items-center gap-2 px-4 py-3 text-gray-400 hover:text-white border-b border-white/10 w-full bg-secondary/95 backdrop-blur transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            <span className="text-sm">Back to Dashboard</span>
          </button>
        )}
        {/* Create Client Modal - rendered inside main for desktop only */}
        {showCreateClient && (
          <div className="hidden md:block p-6 bg-secondary/30 border-b border-white/10">
            <h3 className="font-heading text-lg uppercase text-accent mb-4">Create New Client Account</h3>
            <p className="text-gray-400 text-xs mb-4">This will send an invite email. Once they accept, create a plan for them in the Account tab to set their goal, dates, and payment.</p>
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
              <div><label className="text-gray-400 text-xs block mb-1">Full Name <span className="text-accent">*</span></label><input type="text" value={newClientForm.name} onChange={(e) => setNewClientForm({ ...newClientForm, name: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Sarah Miller" /></div>
              <div><label className="text-gray-400 text-xs block mb-1">Email <span className="text-accent">*</span></label><input type="email" value={newClientForm.email} onChange={(e) => setNewClientForm({ ...newClientForm, email: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="client@email.com" /></div>
              <div><label className="text-gray-400 text-xs block mb-1">Gender <span className="text-accent">*</span></label><select value={newClientForm.gender} onChange={(e) => setNewClientForm({ ...newClientForm, gender: e.target.value as "female" | "male" })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"><option value="female">Female</option><option value="male">Male</option></select></div>
              <div><label className="text-gray-400 text-xs block mb-1">Birthday <span className="text-accent">*</span></label>
                <div className="flex gap-2">
                  <select value={newClientForm.birthday ? newClientForm.birthday.split('-')[1] : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[1] = e.target.value; setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="flex-1 bg-primary/50 border border-white/10 rounded-lg px-2 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Month</option>
                    {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
                  </select>
                  <select value={newClientForm.birthday ? String(parseInt(newClientForm.birthday.split('-')[2])) : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[2] = e.target.value.padStart(2, '0'); setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="w-16 bg-primary/50 border border-white/10 rounded-lg px-2 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Day</option>
                    {Array.from({length: 31}, (_, i) => <option key={i+1} value={(i+1).toString()}>{i+1}</option>)}
                  </select>
                  <select value={newClientForm.birthday ? newClientForm.birthday.split('-')[0] : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[0] = e.target.value; setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="w-24 bg-primary/50 border border-white/10 rounded-lg px-2 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Year</option>
                    {Array.from({length: 80}, (_, i) => { const y = new Date().getFullYear() - 12 - i; return <option key={y} value={y.toString()}>{y}</option>; })}
                  </select>
                </div>
              </div>
            </div>
            {/* Cycle tracking checkbox — only shows when gender is Female */}
            {newClientForm.gender === 'female' && (
            <div className="flex items-center gap-3 mb-4">
              <button type="button" onClick={() => setNewClientForm({ ...newClientForm, trackCycle: !newClientForm.trackCycle })} className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${newClientForm.trackCycle ? "bg-accent border-accent" : "border-gray-500 hover:border-accent"}`}>{newClientForm.trackCycle && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}</button>
              <div>
                <span className="text-white text-sm">Track menstrual cycle</span>
                <p className="text-gray-500 text-xs">Client will be asked to consent on first login</p>
              </div>
            </div>
            )}
            <div className="flex gap-3"><button onClick={handleCreateClient} disabled={createLoading || !newClientForm.name || !newClientForm.email || !newClientForm.birthday} className="bg-accent hover:bg-orange-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{createLoading ? "Creating..." : "Create Account & Send Invite"}</button><button onClick={() => setShowCreateClient(false)} className="text-gray-400 hover:text-white text-sm">Cancel</button></div>
            {createError && <p role="alert" className="text-red-400 text-xs mt-2">{createError}</p>}
          </div>
        )}

        {selectedClientData ? (
          <div className="flex flex-col h-full">
            {/* FIXED HEADER: Client name + condensed stats + tabs */}
            <div className={`flex-shrink-0 bg-primary transition-shadow ${adminHeaderScrolled ? 'shadow-lg shadow-black/30 border-b border-white/10' : 'border-b border-white/5'}`}>
              {/* Full client header (shown when not scrolled) */}
              <div className={`px-6 pt-5 pb-3 transition-all ${adminHeaderScrolled ? 'hidden' : ''}`}>
                <div className="flex items-center justify-between flex-wrap gap-4">
                  <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full overflow-hidden flex-shrink-0 bg-secondary flex items-center justify-center">
                  {(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl) ? (
                    <img src={(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl)!} alt={selectedClientData.name} className="w-10 h-10 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'block'); }} />
                  ) : null}
                  {selectedClientData.gender === "female" ? (
                    <svg className={`w-10 h-10 ${(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#4a3060"/><circle cx="18" cy="13" r="6" fill="#d4a0c0"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#d4a0c0"/><circle cx="18" cy="13" r="4.5" fill="#f0d0e0"/><path d="M13.5 10c0 0 1-3 4.5-3s4.5 3 4.5 3" stroke="#4a3060" strokeWidth="1.5" fill="none"/></svg>
                  ) : (
                    <svg className={`w-10 h-10 ${(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl) ? 'hidden' : ''}`} viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="18" fill="#2d4a5a"/><circle cx="18" cy="13" r="6" fill="#a0c4d4"/><path d="M8 32c0-5.5 4.5-10 10-10s10 4.5 10 10" fill="#a0c4d4"/><circle cx="18" cy="13" r="4.5" fill="#d0e8f0"/><path d="M12 11h12v2c0 1-2 2-6 2s-6-1-6-2v-2z" fill="#2d4a5a" opacity="0.5"/></svg>
                  )}
                </div>
                <div>
                <div className="flex items-center gap-3">
                  <h2 className="font-heading text-2xl uppercase text-white">{selectedClientData.name}</h2>
                  {/* Coaches badges */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[...selectedClientData.coaches].sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0)).map(coach => (
                      <span key={coach.coachId} className={`text-xs px-2 py-0.5 rounded-full border ${coach.isDefault ? 'bg-gold/20 border-gold/40 text-gold' : 'bg-purple-500/10 border-purple-500/30 text-purple-300'}`}>
                        {coach.coachName.split(' ')[0]}{coach.isDefault ? ' ★' : ''}
                      </span>
                    ))}
                    {/* Add coach button */}
                    <div className="relative">
                      <button onClick={() => setShowCoachDropdown(!showCoachDropdown)} className="text-xs px-2 py-0.5 rounded-full border border-dashed border-white/20 text-gray-400 hover:text-white hover:border-white/40 transition-colors">+</button>
                      {showCoachDropdown && (
                        <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowCoachDropdown(false)} />
                        <div className="fixed left-4 right-4 top-32 md:absolute md:top-full md:left-auto md:right-0 md:mt-1 md:min-w-64 md:max-w-none z-50 bg-secondary border border-white/10 rounded-lg shadow-xl p-3 max-h-[60vh] overflow-y-auto">
                          <p className="text-gray-400 text-xs font-heading uppercase mb-2 px-1">Manage Coaches</p>
                          {/* Current coaches with remove/default options */}
                          {selectedClientData.coaches.length > 0 && (
                            <div className="mb-2 pb-2 border-b border-white/5 space-y-1">
                              {selectedClientData.coaches.map(coach => (
                                <div key={coach.coachId} className="flex items-center gap-2 px-1 py-1.5 rounded hover:bg-white/5">
                                  <span className={`text-sm font-medium flex-1 text-left ${coach.isDefault ? 'text-accent' : 'text-white'}`}>{coach.coachName}</span>
                                  <div className="flex items-center gap-1 flex-shrink-0">
                                    {coach.isDefault && <span className="text-[10px] text-accent bg-accent/10 px-1.5 py-0.5 rounded">Default</span>}
                                    {!coach.isDefault && (
                                      <button onClick={() => handleSetDefaultCoach(coach.coachId)} className="text-[10px] text-gray-400 hover:text-accent px-1.5 py-0.5 rounded border border-white/10 hover:border-accent/30">Set Default</button>
                                    )}
                                    {selectedClientData.coaches.length > 1 && (
                                      <button onClick={() => handleRemoveCoach(coach.coachId)} className="text-[10px] text-gray-400 hover:text-red-400 px-1.5 py-0.5 rounded border border-white/10 hover:border-red-500/30">Remove</button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                          {/* Available coaches to add */}
                          {allCoaches.filter(c => !selectedClientData.coaches.some(cc => cc.coachId === c.id)).length > 0 && (
                            <>
                              <p className="text-gray-500 text-[10px] uppercase px-1 mb-1">Add Coach</p>
                              {allCoaches.filter(c => !selectedClientData.coaches.some(cc => cc.coachId === c.id)).map(coach => (
                                <button key={coach.id} onClick={() => handleAssignCoach(coach.id)} disabled={coachAssigning} className="w-full text-left px-1 py-1.5 text-sm text-gray-300 hover:text-white hover:bg-accent/10 rounded transition-colors disabled:opacity-50">
                                  + {coach.name}
                                </button>
                              ))}
                            </>
                          )}
                          {allCoaches.filter(c => !selectedClientData.coaches.some(cc => cc.coachId === c.id)).length === 0 && selectedClientData.coaches.length > 0 && (
                            <p className="text-gray-500 text-xs px-1 py-1">All coaches assigned</p>
                          )}
                          <button onClick={() => setShowCoachDropdown(false)} className="w-full text-center text-gray-500 hover:text-white text-xs mt-2 pt-2 border-t border-white/5 py-1">Close</button>
                        </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <p className="text-sm">
                  {selectedClientData.inviteStatus !== "accepted"
                    ? <span className={selectedClientData.inviteStatus === "pending" ? "text-blue-400" : "text-red-400"}>{selectedClientData.inviteStatus === "pending" ? "Invite pending" : "Invite expired"}</span>
                    : selectedClientData.goal
                      ? <span className="text-gray-400">{selectedClientData.goal}</span>
                      : selectedClientData.hasActivePlan
                        ? <span className="text-green-400">Active plan</span>
                        : <span className="text-yellow-400">No active plan</span>
                  }
                </p>
              </div>
              </div>
              {/* Draft count removed for cleaner UI */}
            </div>
              </div>

              {/* Condensed header (shown when scrolled) */}
              <div className={`px-6 py-2.5 transition-all ${adminHeaderScrolled ? 'flex items-center gap-4' : 'hidden'}`}>
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <h2 className="font-heading text-sm uppercase text-white truncate">{selectedClientData.name}</h2>
                  <span className="text-gray-500 text-xs hidden sm:inline">—</span>
                  <span className="text-gray-400 text-xs hidden sm:inline truncate">
                    {displayMilesCompleted.toFixed(1)}/{displayMilesProgrammed.toFixed(1)} {distUnitShort} · {displayMarked.length}/{displayWorkouts.length} workouts · {displayCompletion}%
                  </span>
                </div>
                {clientTab === "plan" && (
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => setAdminWeekOffset(adminWeekOffset - 1)} disabled={adminWeekOffset <= adminMinOffset} className="text-gray-400 hover:text-white disabled:opacity-20 p-0.5"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg></button>
                    <span className="text-white text-xs font-heading uppercase">{getAdminWeekLabel(adminWeekOffset)}</span>
                    <button onClick={() => setAdminWeekOffset(adminWeekOffset + 1)} disabled={adminWeekOffset >= adminMaxOffset} className="text-gray-400 hover:text-white disabled:opacity-20 p-0.5"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg></button>
                  </div>
                )}
              </div>

              {/* Tabs (always in sticky area) */}
              <div className="px-6 pb-2 flex gap-1 flex-wrap">
                {[{ key: "plan", label: "Training & Logs" }, { key: "create", label: "Create Week" }, { key: "drafts", label: `Drafts (${draftWeeks.length})` }, ...(activePlan?.billingMode === 'per_session' || activePlan?.billingMode === 'hybrid' ? [{ key: "sessions", label: "Sessions" }] : []), { key: "messages", label: "Messages" }, { key: "stats", label: "Stats" }, { key: "assessment", label: "Assessment" }, { key: "account", label: "Account" }].map((tab) => (
                  <button key={tab.key} onClick={() => { setClientTab(tab.key as typeof clientTab); setEditingWeek(false); if (tab.key === "messages" && selectedClient) { setUnreadByClient(prev => ({ ...prev, [selectedClient]: 0 })); setTotalUnread(prev => prev - (unreadByClient[selectedClient] || 0)); } if (tab.key === "create" && !editingDraftId) { const _c = clients.find(c => c.id === selectedClient); if (_c?.clientId) refreshActivePlanAndSessions(_c.clientId); setWeekPlan({ dateRange: "", focus: "", coachMessage: "", days: [ { day: "Monday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Tuesday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Wednesday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Thursday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Friday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Saturday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }, { day: "Sunday", sessionType: "remote" as "remote" | "in_person", workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] } ] }); setSelectedWeekStart(null); setWeekDateWarning(""); } }} className={`px-4 py-2 rounded-lg text-xs font-heading uppercase tracking-wider transition-colors relative ${clientTab === tab.key ? "bg-accent/20 text-accent" : "text-gray-400 hover:text-white hover:bg-white/5"}`}>
                    {tab.label}
                    {tab.key === "messages" && selectedClient && unreadByClient[selectedClient] > 0 && (
                      <span className="absolute -top-1 -right-1 bg-accent text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center">{unreadByClient[selectedClient]}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
            {/* END STICKY HEADER */}

            {/* SCROLLABLE CONTENT */}
            <div ref={mainContentRef} className={`flex-1 overflow-y-auto p-6 overscroll-y-contain ${clientTab === 'messages' ? 'pb-6 flex flex-col' : 'pb-20 space-y-6'}`}>

            {/* Stats Card (hidden on Messages/Account/Sessions tabs) */}
            {clientTab !== "messages" && clientTab !== "account" && clientTab !== "sessions" && (
            <div className="bg-secondary/30 border border-white/10 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-heading text-sm uppercase text-gray-400">Stats</h3>
                <div className="flex gap-1">
                  <button onClick={() => setAdminStatsFilter("currentWeek")} className={`px-3 py-1 rounded text-xs ${adminStatsFilter === "currentWeek" ? "bg-accent/20 text-accent" : "text-gray-500 hover:text-white"}`}>This Week</button>
                  <button onClick={() => setAdminStatsFilter("currentPlan")} className={`px-3 py-1 rounded text-xs ${adminStatsFilter === "currentPlan" ? "bg-accent/20 text-accent" : "text-gray-500 hover:text-white"}`}>Current Plan</button>
                  <button onClick={() => setAdminStatsFilter("allTime")} className={`px-3 py-1 rounded text-xs ${adminStatsFilter === "allTime" ? "bg-accent/20 text-accent" : "text-gray-500 hover:text-white"}`}>All Time</button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                <div className="text-center"><p className="font-heading text-xl text-accent">{displayMilesProgrammed > 0 ? displayMilesCompleted.toFixed(2) : "—"}<span className="text-gray-300 text-sm">/{displayMilesProgrammed > 0 ? displayMilesProgrammed.toFixed(2) : "—"}</span></p><p className="text-gray-300 text-xs">{distUnitLabel}</p></div>
                <div className="text-center"><p className="font-heading text-xl text-white">{displayMarked.length}/{displayWorkouts.length}</p><p className="text-gray-300 text-xs">Programmed Workouts</p></div>
                <div className="text-center"><p className="font-heading text-xl text-cyan-400">{(selectedWeek?.clientWorkouts || []).length}</p><p className="text-gray-300 text-xs">Client Workouts</p></div>
                <div className="text-center"><p className="font-heading text-xl text-gold">{displayAvgRpe}</p><p className="text-gray-300 text-xs">Avg Effort</p></div>
                <div className="text-center"><p className="font-heading text-xl text-green-400">{displayCompletion}%</p><p className="text-gray-300 text-xs">Completion</p></div>
              </div>
            </div>
            )}

            {/* Invite Status Banner */}
            {selectedClientData.inviteStatus !== "accepted" && (
              <div className={`flex items-center justify-between rounded-xl p-4 ${selectedClientData.inviteStatus === "pending" ? "bg-blue-500/10 border border-blue-500/20" : "bg-red-500/10 border border-red-500/20"}`}>
                <div className="flex items-center gap-3">
                  {selectedClientData.inviteStatus === "pending" ? (
                    <svg className="w-5 h-5 text-blue-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  ) : (
                    <svg className="w-5 h-5 text-red-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
                  )}
                  <div>
                    <p className={`text-sm font-medium ${selectedClientData.inviteStatus === "pending" ? "text-blue-400" : "text-red-400"}`}>
                      {selectedClientData.inviteStatus === "pending" ? "Invite Pending" : "Invite Expired"}
                    </p>
                    <p className="text-gray-400 text-xs">
                      {selectedClientData.inviteStatus === "pending" 
                        ? `Invite sent to ${selectedClientData.email}. Waiting for them to set their password.`
                        : `The invite link sent to ${selectedClientData.email} has expired. Resend to give them a new link.`
                      }
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => handleCopyInviteLink(selectedClientData.id)}
                    disabled={copyingLink}
                    title="Get a one-time setup link you can text or message to your client if the email isn't arriving"
                    className="bg-secondary border border-white/15 hover:border-accent/40 text-gray-200 hover:text-white font-bold py-2 px-4 rounded-lg text-xs disabled:opacity-50"
                  >
                    {copyingLink ? "Generating..." : copyLinkStatus === 'copied' ? "Link copied ✓" : copyLinkStatus === 'shown' ? "Link shown" : "Copy Invite Link"}
                  </button>
                  <button
                    onClick={() => handleResendInvite(selectedClientData.id)}
                    disabled={resendingInvite}
                    className="bg-accent hover:bg-orange-700 text-white font-bold py-2 px-4 rounded-lg text-xs disabled:opacity-50"
                  >
                    {resendingInvite ? "Sending..." : resendSuccess ? "Sent ✓" : "Resend Invite"}
                  </button>
                </div>
              </div>
            )}

            {/* TRAINING & LOGS */}
            {clientTab === "plan" && (
              <div className="space-y-6">
                {/* Go to current week link (only when not on current week) */}
                {adminWeekOffset !== 0 && (
                  <div className={adminWeekOffset < 0 ? "text-right" : "text-left"}>
                    <button onClick={() => setAdminWeekOffset(0)} className="text-accent text-xs hover:underline">{adminWeekOffset < 0 ? "Go to current week →" : "← Go to current week"}</button>
                  </div>
                )}

                {/* Week Navigation */}
                <div className="flex items-center justify-between bg-secondary/30 border border-white/10 rounded-xl px-4 py-3">
                  <button onClick={() => setAdminWeekOffset(adminWeekOffset - 1)} aria-label="Previous week" disabled={adminWeekOffset <= adminMinOffset} className="text-gray-400 hover:text-white disabled:opacity-20 disabled:cursor-not-allowed p-1.5 rounded-lg hover:bg-white/5 transition-colors"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg></button>
                  <div className="text-center">
                    {adminWeekOffset === 0 && <span className="inline-block bg-accent/10 border border-accent/30 rounded py-0.5 px-3 text-accent font-heading text-[10px] uppercase mb-0.5">Current Week</span>}
                    <p className="font-heading text-lg uppercase text-white">{getAdminWeekLabel(adminWeekOffset)}</p>
                    <div className="flex items-center justify-center gap-2 mt-0.5">
                      {selectedWeek && <span className="text-gray-400 text-xs">{selectedWeek.focus}</span>}
                      {selectedWeek && <span className="text-white text-xs font-medium bg-white/5 px-2 py-0.5 rounded">{selectedWeek.workouts.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + (w.miles != null && w.miles > 0 ? convertDist(w.miles, w.distanceUnit) : 0), 0).toFixed(1)} {distUnitShort}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedWeek && adminWeekOffset >= 0 && <button onClick={() => { if (editingWeek) { setEditingWeek(false); setEditedWorkouts({}); setEditCrossTrainingStructures({}); setEditRunStructures({}); } else { enterEditMode(); } }} className="text-accent text-xs hover:underline">{editingWeek ? "Cancel Edit" : "Edit Week"}</button>}
                    {selectedWeek && adminWeekOffset < 0 && <span className="text-gray-400 text-xs italic">Past week (locked)</span>}
                    {/* Works for past, current and future weeks. Hidden while editing, since the template copies what is SAVED. */}
                    {selectedWeek && !editingWeek && (
                      <button onClick={() => (showWeekTemplateBox ? closeWeekTemplateBox() : openWeekTemplateBox())} aria-expanded={showWeekTemplateBox} className="text-accent text-xs hover:underline">Save as template</button>
                    )}
                    <button onClick={() => setAdminWeekOffset(adminWeekOffset + 1)} aria-label="Next week" disabled={adminWeekOffset >= adminMaxOffset} className="text-gray-400 hover:text-white disabled:opacity-20 disabled:cursor-not-allowed p-1.5 rounded-lg hover:bg-white/5 transition-colors"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg></button>
                  </div>
                </div>

                {/* No plan for this week */}
                {!selectedWeek && (
                  <div className="text-center py-8 bg-secondary/30 border border-white/10 rounded-xl">
                    <p className="text-gray-500">No published plan for this week.</p>
                    <p className="text-gray-400 text-xs mt-1">Create a week plan or navigate to a week that has one.</p>
                  </div>
                )}

                {/* Has a plan — show content */}
                {selectedWeek && (
                  <>

                {/* Save this saved week as a reusable template */}
                {showWeekTemplateBox && !editingWeek && (
                  <div className="bg-gold/5 border border-gold/20 rounded-lg p-4">
                    <p className="text-gold text-xs font-heading uppercase mb-2">Save {selectedWeek?.dateRange} as a template</p>
                    <p className="text-gray-400 text-xs mb-3">Saves this week&apos;s workouts, focus and weekly message as a reusable template you can load for any client. It copies the programming only, not {selectedClientData?.name.split(" ")[0] || "the client"}&apos;s logs or Strava data. The weekly message and workout notes are copied word for word, so edit them after loading if they mention this client.</p>
                    <div className="grid md:grid-cols-2 gap-3 mb-3">
                      <div>
                        <label htmlFor="week-template-name" className="text-gray-400 text-xs block mb-1">Template Name *</label>
                        <input id="week-template-name" type="text" value={weekTemplateName} onChange={(e) => setWeekTemplateName(e.target.value)} maxLength={120} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" />
                      </div>
                      <div>
                        <label htmlFor="week-template-category" className="text-gray-400 text-xs block mb-1">Category (optional)</label>
                        <input id="week-template-category" type="text" value={weekTemplateCategory} onChange={(e) => setWeekTemplateCategory(e.target.value)} maxLength={60} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" />
                      </div>
                    </div>
                    <div className="flex gap-3">
                      <button onClick={handleSaveWeekAsTemplate} disabled={!weekTemplateName.trim() || savingWeekTemplate} className="bg-gold hover:bg-yellow-600 text-primary font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingWeekTemplate ? "Saving..." : "Save Template"}</button>
                      <button onClick={closeWeekTemplateBox} className="text-gray-400 text-sm">Cancel</button>
                    </div>
                  </div>
                )}

                {/* Coach Message — slim collapsible banner */}
                <div className="border border-gold/20 rounded-lg overflow-hidden">
                  <button onClick={() => setWeeklyMessageExpanded(!weeklyMessageExpanded)} className="w-full flex items-center justify-between px-4 py-2 bg-gold/5 hover:bg-gold/10 transition-colors text-left">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span className="text-gold text-xs font-heading uppercase flex-shrink-0">Weekly Message</span>
                      {!weeklyMessageExpanded && <span className="text-gray-400 text-xs truncate">{selectedWeek?.coachMessage || 'No message'}</span>}
                    </div>
                    <svg className={`w-3.5 h-3.5 text-gold/60 flex-shrink-0 transition-transform ${weeklyMessageExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </button>
                  {weeklyMessageExpanded && (
                    <div className="px-4 py-2.5 border-t border-gold/10">
                      {editingWeek ? <textarea value={editedCoachMessage} onChange={(e) => setEditedCoachMessage(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} /> : <p className="text-gray-300 text-sm">{selectedWeek?.coachMessage || <span className="text-gray-600 italic">No message</span>}</p>}
                    </div>
                  )}
                </div>

                {/* Workouts */}
                <DragDropProvider weekId={selectedWeek.weekId} onMoveWorkout={handleCoachDragMove}>
                <div className="space-y-3">
                  {/* Expand/Collapse All */}
                  <div className="flex justify-end mb-2">
                    <button onClick={() => { const allDays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']; const newState: Record<string,boolean> = {}; allDays.forEach(d => newState[d] = true); setAdminExpandedDays(newState); }} className="text-gray-400 hover:text-white text-xs mr-2">Expand All</button>
                    <button onClick={() => { const allDays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']; const newState: Record<string,boolean> = {}; allDays.forEach(d => newState[d] = false); setAdminExpandedDays(newState); }} className="text-gray-400 hover:text-white text-xs">Collapse All</button>
                  </div>
                  {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => {
                    // Blank cards the coach has added to this day in Edit Week (not saved yet).
                    const addedRowsForDay: any[] = editingWeek
                      ? addedWorkouts
                          .filter(a => (editedWorkouts[a.id]?.day || a.day) === day)
                          .map(a => ({ id: a.id, day, type: '', trainingType: '', title: '', miles: null, distanceUnit: editDistanceUnits[a.id] || 'mi', description: '', completed: false, isNew: true }))
                      : [];
                    const allDayWorkouts: any[] = [...(selectedWeek?.workouts.filter(w => effectiveDay(w) === day) || []), ...addedRowsForDay];
                    const dayClientWorkouts = (selectedWeek?.clientWorkouts || []).filter(cw => cw.day === day);
                    // A day can end up with a leftover 'rest' row alongside a real workout when a
                    // client moves a workout onto a rest day (the move only changes the workout's
                    // day, it doesn't remove the day's existing rest row). If there's a real
                    // (non-rest) workout on the day, hide the redundant rest row(s) so we don't
                    // show e.g. "Long Run" AND "Rest" on the same day.
                    const hasRealWorkout = allDayWorkouts.some(w => w.type !== 'rest') || dayClientWorkouts.length > 0;
                    const dayWorkouts = hasRealWorkout ? allDayWorkouts.filter(w => w.type !== 'rest') : allDayWorkouts;
                    // A day with no real workout rows is a rest day (e.g. the workout was moved to
                    // another day). Show it as a collapsed Rest Day rather than hiding it, so the
                    // coach sees the full week — matching what the client sees on their plan.
                    const isDayEmpty = !hasRealWorkout;
                    const totalWorkouts = dayWorkouts.filter(w => w.type !== 'rest').length + dayClientWorkouts.length;
                    const daySummary = dayWorkouts.map(w => w.title || getTypeLabel(w.type)).join(', ');
                    const dayMiles = dayWorkouts.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + (w.miles != null ? convertDist(w.miles, w.distanceUnit) : 0), 0);
                    const isAdminDayExpanded = adminExpandedDays[day] ?? adminDefaultExpanded;
                    const adminDayIndex = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].indexOf(day);
                    const adminWeekStart = getAdminMondayForOffset(adminWeekOffset);
                    const adminDayDate = new Date(adminWeekStart);
                    adminDayDate.setDate(adminWeekStart.getDate() + adminDayIndex);
                    const adminDayDateStr = adminDayDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
                    // Determine whether this day is a scheduled in-person session, mirroring the
                    // logic in selectWeek: use concrete scheduled session dates for the week if any
                    // exist, otherwise fall back to the client's recurring weekday pattern. Only
                    // per_session / hybrid clients can have in-person days, and a rest day (no real
                    // workout) is never treated as in-person.
                    const adminBillingMode = activePlan?.billingMode;
                    const adminDayDateISO = `${adminDayDate.getFullYear()}-${String(adminDayDate.getMonth() + 1).padStart(2, '0')}-${String(adminDayDate.getDate()).padStart(2, '0')}`;
                    const adminDayNameToIndex: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 };
                    const adminWeekHasSessionDates = clientSessionDates.some(dateStr => {
                      const d = new Date(dateStr + 'T00:00:00');
                      return d >= adminWeekStart && d < new Date(adminWeekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
                    });
                    const adminScheduledInPerson = adminWeekHasSessionDates
                      ? clientSessionDates.includes(adminDayDateISO)
                      : clientRecurringDays.includes(adminDayNameToIndex[day]);
                    const isAdminInPersonDay = (adminBillingMode === 'per_session' || adminBillingMode === 'hybrid')
                      && adminScheduledInPerson
                      && !isDayEmpty;
                    // Find the concrete session on this day (if any) so we can show its time + location.
                    const adminDaySession = isAdminInPersonDay
                      ? clientSessions.find(s => (s.scheduled_at.match(/^(\d{4}-\d{2}-\d{2})/)?.[1]) === adminDayDateISO)
                      : undefined;
                    const adminSessionTime = adminDaySession
                      ? (() => {
                          const m = adminDaySession.scheduled_at.match(/T(\d{2}):(\d{2})/);
                          if (!m) return '';
                          const h = parseInt(m[1]); const min = m[2];
                          const ampm = h >= 12 ? 'PM' : 'AM';
                          return `${h % 12 || 12}:${min} ${ampm}`;
                        })()
                      : '';
                    const dayCard = (
                      <div key={day} className={`border rounded-xl overflow-hidden ${isAdminInPersonDay ? 'border-blue-500/40' : 'border-white/10'}`}>
                        <button aria-expanded={isAdminDayExpanded} onClick={() => setAdminExpandedDays(prev => ({ ...prev, [day]: !isAdminDayExpanded }))} className="w-full flex items-center justify-between p-3 bg-secondary/30 hover:bg-secondary/50 transition-colors text-left">
                          <div>
                            <span className="text-white font-heading uppercase text-sm">{day}</span>
                            <span className="text-gray-300 text-xs ml-2">{adminDayDateStr}</span>
                            {isAdminInPersonDay && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 ml-2 whitespace-nowrap">🏋️ In-Person{adminSessionTime ? ` · ${adminSessionTime}` : ''}</span>}
                            {!isAdminDayExpanded && !isDayEmpty && <span className="text-gray-400 text-xs ml-3">{daySummary}{dayMiles > 0 ? ` • ${dayMiles.toFixed(1)} ${distUnitShort}` : ''}</span>}
                            {isDayEmpty && <span className="text-gray-500 text-xs ml-3">Rest Day</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            {!isDayEmpty && <span className="text-gray-300 text-xs">{totalWorkouts} workout{totalWorkouts !== 1 ? 's' : ''}</span>}
                            {isDayEmpty && <span className="text-green-400/60 text-xs">Rest</span>}
                            <svg aria-hidden="true" className={`w-4 h-4 text-gray-400 transition-transform ${isAdminDayExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                          </div>
                        </button>
                        {isAdminDayExpanded && (
                        <div className="p-3 space-y-3">
                        {isAdminInPersonDay && (
                          <div className="flex items-center flex-wrap gap-x-3 gap-y-1 bg-blue-500/10 border border-blue-500/20 rounded-lg px-3 py-2">
                            <span className="text-blue-400 text-xs font-bold">🏋️ In-Person Session</span>
                            {adminSessionTime && <span className="text-blue-300 text-xs">🕒 {adminSessionTime}{adminDaySession?.duration_minutes ? ` · ${adminDaySession.duration_minutes} min` : ''}</span>}
                            {adminDaySession?.location && <span className="text-blue-300 text-xs">📍 {adminDaySession.location}</span>}
                            {adminDaySession?.session_type && <span className="text-blue-300 text-xs">{adminDaySession.session_type}</span>}
                            {!adminDaySession && <span className="text-blue-300/70 text-xs">Scheduled via recurring pattern — set a specific time on the Sessions tab.</span>}
                          </div>
                        )}
                        {dayWorkouts.map((w, wi) => (
                    <div key={w.id} data-workout-card className="bg-primary/30 border border-white/5 rounded-xl p-4">
                      {editingWeek && removedWorkoutIds.includes(w.id) ? (
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <span className="text-gray-400 text-sm line-through">{w.day} · {w.title || getTypeLabel(w.type)}</span>
                          <span className="text-yellow-300 text-xs">Will be removed when you click Save Changes</span>
                          <button type="button" onClick={() => toggleRemoveWorkout(w.id)} className="text-xs text-accent underline">Undo</button>
                        </div>
                      ) : (!editingWeek || w.completed) ? (
                        <>
                          <div className="flex items-center gap-4">
                            <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${w.status === "complete" ? "bg-green-500 border-green-500" : w.status === "partial" ? "bg-yellow-500 border-yellow-500" : w.status === "skipped" ? "bg-red-500 border-red-500" : w.completed ? "bg-green-500 border-green-500" : "border-gray-500"}`}>
                              {(w.status === "complete" || (w.completed && !w.status)) && <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                              {w.status === "partial" && <span className="text-white text-xs font-bold">½</span>}
                              {w.status === "skipped" && <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" /></svg>}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-white font-medium text-sm">{w.day}</span>
                                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-400">Programmed</span>
                                {isAdminInPersonDay
                                  ? <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400">🏋️ In-Person</span>
                                  : (adminBillingMode === 'per_session' || adminBillingMode === 'hybrid') && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-500/20 text-gray-400">📱 Remote</span>}
                                <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded-full ${getTypeBadge(w.type)}`}>{getTypeLabel(w.type)}</span>
                                {w.type === "run" && w.trainingType && <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getTrainingTypeBadge(w.trainingType)}`}>{getTrainingTypeLabel(w.trainingType)}</span>}
                                {w.stravaSynced && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 flex items-center gap-1"><svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg>{w.stravaActivityName || 'Synced'}</span>}
                              </div>
                              <p className="text-gray-300 text-sm mt-0.5">{(w as any).structure ? (((w as any).structure.exercises && Array.isArray((w as any).structure.exercises)) ? formatCrossTrainingForDisplay((w as any).structure) : formatStructureForDisplay((w as any).structure)).split('\n').map((line: string, li: number) => <span key={li}>{adminDistanceUnit === 'km' ? line.replace(/(\d+:\d+)(?:-(\d+:\d+))?\/mi/g, (match: string, p1: string, p2: string) => { const conv = (p: string) => { const [m, s] = p.split(':').map(Number); const totalSec = m * 60 + s; const kmSec = Math.round(totalSec / 1.60934); return `${Math.floor(kmSec / 60)}:${(kmSec % 60).toString().padStart(2, '0')}`; }; return p2 ? `${conv(p1)}-${conv(p2)}/km` : `${conv(p1)}/km`; }).replace(/(\d+(?:\.\d+)?)\s*(?:miles|mi)\b/g, (match: string, v: string) => `${(parseFloat(v) * 1.60934).toFixed(2).replace(/\.?0+$/, '')} km`) : adminDistanceUnit === 'mi' ? line.replace(/(\d+:\d+)(?:-(\d+:\d+))?\/km/g, (match: string, p1: string, p2: string) => { const conv = (p: string) => { const [m, s] = p.split(':').map(Number); const totalSec = m * 60 + s; const miSec = Math.round(totalSec * 1.60934); return `${Math.floor(miSec / 60)}:${(miSec % 60).toString().padStart(2, '0')}`; }; return p2 ? `${conv(p1)}-${conv(p2)}/mi` : `${conv(p1)}/mi`; }).replace(/(\d+(?:\.\d+)?)\s*km\b/g, (match: string, v: string) => `${(parseFloat(v) / 1.60934).toFixed(2).replace(/\.?0+$/, '')} mi`) : line}{li < (((w as any).structure.exercises && Array.isArray((w as any).structure.exercises)) ? formatCrossTrainingForDisplay((w as any).structure) : formatStructureForDisplay((w as any).structure)).split('\n').length - 1 ? <br /> : null}</span>) : `${w.title || ''}${w.description ? ` — ${w.description}` : ''}`}</p>
                              {w.paceTarget && <p className="text-accent text-xs mt-0.5">{convertPace(w.paceTarget)}</p>}
                            </div>
                            {w.type === 'swimming' && w.miles != null && w.miles > 0 && (
                              <div className="flex items-baseline gap-1.5 flex-shrink-0">
                                <span className="text-white font-heading text-lg">{w.miles}<span className="text-gray-300 text-xs ml-0.5">m</span></span>
                              </div>
                            )}
                            {(w.type === 'run' || w.type === 'walk') && w.miles != null && w.miles > 0 && <div className="flex items-baseline gap-1.5 flex-shrink-0">
                              {w.completed && w.log?.actualMiles ? (
                                <>
                                  <span className="text-green-400 font-heading text-lg">{convertDist(Number(w.log.actualMiles))}</span>
                                  <span className="text-gray-500 text-xs">/ {convertDist(w.miles, w.distanceUnit)} {distUnitShort}</span>
                                </>
                              ) : (
                                <span className="text-white font-heading text-lg">{convertDist(w.miles, w.distanceUnit)}<span className="text-gray-300 text-xs ml-0.5">{distUnitShort}</span></span>
                              )}
                            </div>}
                          </div>
                          {w.log && (
                            <div className="mt-2 ml-10">
                              <div className="flex flex-wrap gap-1.5">
                                {w.log.rpe && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">RPE</span> <span className="text-white font-medium">{w.log.rpe}/10</span></span>}
                                {w.log.actualMiles && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">{distUnitShort}</span> <span className="text-white font-medium">{convertDist(Number(w.log.actualMiles))}</span></span>}
                                {w.log.actualPace && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Pace</span> <span className="text-white font-medium">{convertPace(w.log.actualPace)}</span></span>}
                                {w.log.duration && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Dur</span> <span className="text-white font-medium">{w.log.duration}</span></span>}
                                {w.log.avgHeartrate && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">HR</span> <span className="text-red-400 font-medium">{w.log.avgHeartrate}</span></span>}
                                {w.log.maxHeartrate && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Max</span> <span className="text-red-400 font-medium">{w.log.maxHeartrate}</span></span>}
                                {w.log.sleep && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Sleep</span> <span className="text-white font-medium">{w.log.sleep}/10</span></span>}
                                {w.log.stress && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Stress</span> <span className="text-white font-medium">{w.log.stress}</span></span>}
                                {w.log.onPeriod === "yes" && clients.find(c => c.id === selectedClient)?.cycleTrackingConsented === true && <span className="text-xs bg-accent/10 rounded px-2 py-1 text-accent font-medium">On Period</span>}
                              </div>
                              {w.log.notes && !w.log.notes.startsWith('Synced from Strava:') && <p className="text-gray-400 text-xs mt-1.5">{w.log.notes}</p>}
                              {w.skipReason && <p className="text-yellow-400 text-xs mt-1.5"><span className="font-medium">{w.status === "skipped" ? "Skipped:" : "Partial:"}</span> {w.skipReason}</p>}
                            </div>
                          )}
                          {w.completed && (
                            <div className="mt-2 ml-10">
                              <button
                                type="button"
                                onClick={() => handleUnlinkWorkout(w.id)}
                                disabled={unlinkingWorkout === w.id}
                                className="text-xs text-gray-400 hover:text-red-400 border border-white/10 hover:border-red-400/40 rounded-lg px-2.5 py-1 transition-colors disabled:opacity-50"
                                title="Mark as not done and unlink any Strava activity so this workout can be moved or edited"
                              >
                                {unlinkingWorkout === w.id ? 'Unlinking…' : (w.stravaSynced ? '↩ Unlink Strava & mark not done' : '↩ Mark not done')}
                              </button>
                            </div>
                          )}
                          {editingWeek && w.completed && (
                            <p className="text-gray-400 text-xs mt-2 italic">This workout has been completed and cannot be edited.</p>
                          )}
                          {/* Workout Comments Thread */}
                          {w.completed && (
                            <div className="mt-3 ml-7 pl-4 border-l-2 border-purple-500/30">
                              {(workoutComments[w.id] || []).map(c => (
                                <div key={c.id} className={`mb-2 ${c.isCoach ? 'bg-purple-500/5 border border-purple-500/10' : 'bg-primary/30 border border-white/5'} rounded-lg p-2`}>
                                  <div className="flex items-center gap-2 mb-0.5">
                                    <span className={`text-xs font-bold ${c.isCoach ? 'text-purple-400' : 'text-accent'}`}>{c.userName}</span>
                                    <span className="text-gray-400 text-xs">{new Date(c.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                                  </div>
                                  <p className="text-gray-300 text-xs">{c.message}</p>
                                </div>
                              ))}
                              <div className="flex gap-2 mt-2">
                                <input type="text" value={commentInput[w.id] || ''} onChange={(e) => setCommentInput(prev => ({ ...prev, [w.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') handleSendWorkoutComment(w.id); }} className="flex-1 bg-primary/50 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="Add a comment on this workout..." />
                                <button onClick={() => handleSendWorkoutComment(w.id)} disabled={sendingComment === w.id || !commentInput[w.id]?.trim()} className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-1.5 px-3 rounded-lg text-xs disabled:opacity-50">{sendingComment === w.id ? '...' : 'Send'}</button>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        /* EDIT MODE - full workout editing */
                        <div className="space-y-2">
                          {/* Move this workout to another day (applied when the coach clicks Save Changes). */}
                          {(editedWorkouts[w.id]?.type || w.type) !== 'rest' && (() => {
                            const shownDay = editedWorkouts[w.id]?.day || w.day;
                            const movedFrom = shownDay !== w.day ? w.day : null;
                            // Where it was saved is what the server checks, so judge the move from the SAVED day.
                            // A card that has not been saved yet has no Strava match or session to protect.
                            const lockedReason = (w as any).isNew ? null : workoutMoveLockedReason(w);
                            const pickerOpen = movingWorkoutId === w.id;
                            return (
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  {/* Desktop: drag this grip onto another day. Phones/keyboards: use the button. */}
                                  {!(w as any).isNew && <DragHandle workoutId={w.id} workoutType="programmed" day={shownDay} title={w.title || w.trainingType || w.type} disabled={!!lockedReason} />}
                                  <button
                                    type="button"
                                    onClick={() => !lockedReason && setMovingWorkoutId(pickerOpen ? null : w.id)}
                                    disabled={!!lockedReason}
                                    aria-expanded={pickerOpen}
                                    title={lockedReason || 'Move this workout to a different day'}
                                    className="text-xs font-medium px-2.5 py-1 rounded-lg border border-white/10 text-accent hover:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed disabled:text-gray-400"
                                  >
                                    ↔ Move to another day
                                  </button>
                                  {movedFrom && (
                                    <>
                                      <span className="text-yellow-300 text-xs">Moving from {movedFrom} (not saved yet)</span>
                                      <button type="button" onClick={() => updateEditedWorkout(w.id, 'day', w.day)} className="text-gray-400 hover:text-white text-xs underline">Undo</button>
                                    </>
                                  )}
                                  {lockedReason && <span className="text-gray-500 text-[11px]">{lockedReason}</span>}
                                </div>
                                {pickerOpen && !lockedReason && (
                                  <div role="group" aria-label="Choose a day to move this workout to" className="flex flex-wrap gap-1.5 mt-2">
                                    {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => {
                                      const isShown = d === shownDay;
                                      const blocked = !isShown && !!dayDropBlockedReason(d);
                                      return (
                                        <button
                                          key={d}
                                          type="button"
                                          disabled={blocked}
                                          aria-pressed={isShown}
                                          title={blocked ? `${d} has an in-person session scheduled` : isShown ? 'Current day' : `Move to ${d}`}
                                          onClick={() => { updateEditedWorkout(w.id, 'day', d); setMovingWorkoutId(null); }}
                                          className={`text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors ${isShown ? 'bg-accent/20 border-accent/50 text-accent' : 'border-white/10 text-gray-300 hover:border-accent/40 hover:text-white'} disabled:opacity-30 disabled:cursor-not-allowed`}
                                        >
                                          {d.slice(0, 3)}{blocked ? ' 🏋️' : ''}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          <div className="flex items-center gap-3">
                            <span className="text-white font-heading text-sm uppercase w-24">{editedWorkouts[w.id]?.day || w.day}</span>
                            {(w as any).isNew && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-500/20 text-green-400">New</span>}
                            <button
                              type="button"
                              onClick={() => ((w as any).isNew ? discardAddedRow(w.id) : toggleRemoveWorkout(w.id))}
                              disabled={!(w as any).isNew && !!workoutRemoveLockedReason(w)}
                              className="order-last ml-auto text-xs text-red-400 hover:text-red-300 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-red-400"
                              title={(w as any).isNew ? 'Discard this new workout' : (workoutRemoveLockedReason(w) || 'Remove this workout (applied when you click Save Changes)')}
                            >
                              {(w as any).isNew ? 'Discard' : 'Remove'}
                            </button>
                            <select value={editedWorkouts[w.id]?.type || w.type} onChange={(e) => { const newType = e.target.value; updateEditedWorkout(w.id, 'type', newType); if (newType === 'rest') { updateEditedWorkout(w.id, 'trainingType', 'Rest'); updateEditedWorkout(w.id, 'miles', ''); updateEditedWorkout(w.id, 'title', ''); updateEditedWorkout(w.id, 'description', ''); updateEditedWorkout(w.id, 'paceTarget', ''); } else if (newType !== 'run' && newType !== 'walk') { updateEditedWorkout(w.id, 'trainingType', ''); updateEditedWorkout(w.id, 'miles', ''); updateEditedWorkout(w.id, 'title', ''); updateEditedWorkout(w.id, 'description', ''); updateEditedWorkout(w.id, 'paceTarget', ''); } else { updateEditedWorkout(w.id, 'trainingType', ''); updateEditedWorkout(w.id, 'title', ''); updateEditedWorkout(w.id, 'description', ''); updateEditedWorkout(w.id, 'paceTarget', ''); updateEditedWorkout(w.id, 'miles', ''); } }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                              {!(editedWorkouts[w.id]?.type || w.type) && <option value="" disabled>Select type *</option>}
                              {workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                            </select>
                            {(editedWorkouts[w.id]?.type || w.type) === "run" && (
                              <>
                                <select value={editedWorkouts[w.id]?.trainingType || ''} onChange={(e) => updateEditedWorkout(w.id, 'trainingType', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                                  <option value="" disabled>Select Run Type *</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals (Run/Walk)</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed Workout - Road</option><option value="SpeedTrack">Speed Workout - Track</option><option value="Trail">Trail</option>
                                </select>
                                <div className="flex items-center gap-1">
                                  <span className={`w-14 bg-primary/30 border border-white/5 rounded px-2 py-1 text-xs text-center ${editedWorkouts[w.id]?.miles ? 'text-white' : 'text-gray-500'}`}>{editedWorkouts[w.id]?.miles || '—'}</span>
                                  <button type="button" onClick={() => setEditDistanceUnits(prev => ({ ...prev, [w.id]: (prev[w.id] || "mi") === "km" ? "mi" : "km" }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-xs font-bold hover:border-accent"><span className={(editDistanceUnits[w.id] || "mi") === "km" ? "text-accent" : "text-white"}>{(editDistanceUnits[w.id] || "mi") === "km" ? "km" : "mi"}</span></button>
                                  {(() => { const paceDisplay = getPaceRangeFromStructure(editRunStructures[w.id], (editDistanceUnits[w.id] || "mi") === "km" ? "km" : "mi"); return paceDisplay ? <span className="text-accent text-xs px-2 py-1 bg-primary/30 border border-accent/20 rounded">{paceDisplay}</span> : null; })()}
                                </div>
                              </>
                            )}
                            {(editedWorkouts[w.id]?.type || w.type) === "walk" && (
                              <>
                                <select value={editedWorkouts[w.id]?.trainingType || ''} onChange={(e) => updateEditedWorkout(w.id, 'trainingType', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                                  <option value="" disabled>Walk Type *</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                                </select>
                                <div className="flex items-center gap-1"><input type="text" value={editedWorkouts[w.id]?.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) updateEditedWorkout(w.id, 'miles', v); }} className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Dist *" /><button type="button" onClick={() => setEditDistanceUnits(prev => ({ ...prev, [w.id]: (prev[w.id] || "mi") === "km" ? "mi" : "km" }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-xs font-bold hover:border-accent"><span className={(editDistanceUnits[w.id] || "mi") === "km" ? "text-accent" : "text-white"}>{(editDistanceUnits[w.id] || "mi") === "km" ? "km" : "mi"}</span></button><input type="text" value={editedWorkouts[w.id]?.paceTarget || ''} onChange={(e) => updateEditedWorkout(w.id, 'paceTarget', e.target.value)} className="w-20 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder={`Pace /${(editDistanceUnits[w.id] || "mi")}`} /></div>
                              </>
                            )}
                            {(editedWorkouts[w.id]?.type || w.type) === "swimming" && (
                              <>
                                <select value={editedWorkouts[w.id]?.trainingType || ''} onChange={(e) => updateEditedWorkout(w.id, 'trainingType', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                                  <option value="" disabled>Swim Type *</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                </select>
                                <div className="flex items-center gap-1"><input type="text" value={editedWorkouts[w.id]?.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) updateEditedWorkout(w.id, 'miles', v); }} className="w-16 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Meters *" /><span className="text-gray-400 text-xs">m</span></div>
                              </>
                            )}
                          </div>
                          {(editedWorkouts[w.id]?.type || w.type) !== "rest" && (editedWorkouts[w.id]?.type || w.type) !== "run" && (editedWorkouts[w.id]?.type || w.type) !== "cross" && (
                            <div className="grid md:grid-cols-2 gap-2">
                              <input type="text" value={editedWorkouts[w.id]?.title || ''} onChange={(e) => updateEditedWorkout(w.id, 'title', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" />
                              <input type="text" value={editedWorkouts[w.id]?.description || ''} onChange={(e) => updateEditedWorkout(w.id, 'description', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Description" />
                            </div>
                          )}
                          {(editedWorkouts[w.id]?.type || w.type) === "run" && (
                            <>
                              <div className="grid md:grid-cols-2 gap-2">
                                <input type="text" value={editedWorkouts[w.id]?.title || ''} onChange={(e) => updateEditedWorkout(w.id, 'title', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" />
                              </div>
                              <StructuredRunBuilder
                                structure={editRunStructures[w.id] || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (editDistanceUnits[w.id] || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (editDistanceUnits[w.id] || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                distanceUnit={editDistanceUnits[w.id] || adminDistanceUnit}
                                onChange={(structure) => {
                                  setEditRunStructures(prev => ({ ...prev, [w.id]: structure }));
                                  const totalDist = calculateTotalDistance(structure, (editDistanceUnits[w.id] || adminDistanceUnit) === 'km' ? 'km' : 'mi');
                                  if (totalDist > 0) {
                                    updateEditedWorkout(w.id, 'miles', totalDist.toString());
                                  }
                                }}
                              />
                            </>
                          )}
                          {((editedWorkouts[w.id]?.type || w.type) === "run" || (editedWorkouts[w.id]?.type || w.type) === "walk") && (
                            <div className="grid md:grid-cols-2 gap-2">
                              <input type="text" value={editedWorkouts[w.id]?.location || ''} onChange={(e) => updateEditedWorkout(w.id, 'location', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Location" />
                              <input type="text" value={editedWorkouts[w.id]?.coachNotes || ''} onChange={(e) => updateEditedWorkout(w.id, 'coachNotes', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" />
                            </div>
                          )}
                          {(editedWorkouts[w.id]?.type || w.type) === "cross" && (
                            <>
                              <div className="mt-1">
                                <input type="text" value={editedWorkouts[w.id]?.title || ''} onChange={(e) => updateEditedWorkout(w.id, 'title', e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" />
                              </div>
                              <StructuredCrossTrainingBuilder
                                structure={editCrossTrainingStructures[w.id] || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                weightUnit={adminWeightUnit}
                                exerciseLibrary={exerciseLibrary}
                                workoutType="cross"
                                onChange={(crossTrainingStructure) => {
                                  setEditCrossTrainingStructures(prev => ({ ...prev, [w.id]: crossTrainingStructure }));
                                  const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                  updateEditedWorkout(w.id, 'description', desc);
                                }}
                              />
                              <div className="mt-2">
                                <input type="text" value={editedWorkouts[w.id]?.coachNotes || ''} onChange={(e) => updateEditedWorkout(w.id, 'coachNotes', e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" />
                              </div>
                            </>
                          )}
                          {((editedWorkouts[w.id]?.type || w.type) === "strength" || (editedWorkouts[w.id]?.type || w.type) === "hiit" || (editedWorkouts[w.id]?.type || w.type) === "stretching") && (
                            <>
                              <div className="mt-1">
                                <input type="text" value={editedWorkouts[w.id]?.title || ''} onChange={(e) => updateEditedWorkout(w.id, 'title', e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" />
                              </div>
                              <StructuredCrossTrainingBuilder
                                structure={editCrossTrainingStructures[w.id] || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                weightUnit={adminWeightUnit}
                                exerciseLibrary={exerciseLibrary}
                                workoutType={(editedWorkouts[w.id]?.type || w.type)}
                                showRounds={(editedWorkouts[w.id]?.type || w.type) === "hiit"}
                                onChange={(crossTrainingStructure) => {
                                  setEditCrossTrainingStructures(prev => ({ ...prev, [w.id]: crossTrainingStructure }));
                                  const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                  updateEditedWorkout(w.id, 'description', desc);
                                }}
                              />
                              <div className="mt-2">
                                <input type="text" value={editedWorkouts[w.id]?.coachNotes || ''} onChange={(e) => updateEditedWorkout(w.id, 'coachNotes', e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" />
                              </div>
                            </>
                          )}
                          {(editedWorkouts[w.id]?.type || w.type) === "swimming" && (
                            <div className="grid md:grid-cols-2 gap-2 mt-1">
                              <input type="text" value={editedWorkouts[w.id]?.title || ''} onChange={(e) => updateEditedWorkout(w.id, 'title', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title (e.g. 10x100m sprints)" />
                              <input type="text" value={editedWorkouts[w.id]?.coachNotes || ''} onChange={(e) => updateEditedWorkout(w.id, 'coachNotes', e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" />
                              <textarea value={editedWorkouts[w.id]?.description || ''} onChange={(e) => updateEditedWorkout(w.id, 'description', e.target.value)} className="md:col-span-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                        {/* Client-Added Workouts for this day */}
                        {dayClientWorkouts.map(cw => (
                          <div key={cw.id} className={`${cw.source === 'strava' ? 'bg-orange-500/5 border-orange-500/20' : 'bg-cyan-500/5 border-cyan-500/20'} border rounded-xl p-4`}>
                            <div className="flex items-start gap-4">
                              <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${cw.completed ? 'bg-green-500 border-2 border-green-500' : cw.source === 'strava' ? 'bg-orange-500/20 border-2 border-orange-400' : 'bg-cyan-500 border-2 border-cyan-500'}`}>
                                {cw.completed ? <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg> : cw.source === 'strava' ? <svg className="w-3 h-3 text-orange-400" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg> : <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" /></svg>}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  {cw.source === 'strava' ? (
                                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-400">Extra</span>
                                  ) : (
                                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-400">Client</span>
                                  )}
                                  <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded-full ${getTypeBadge(cw.type)}`}>{getTypeLabel(cw.type)}</span>
                                  {cw.trainingType && <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getTrainingTypeBadge(cw.trainingType)}`}>{getTrainingTypeLabel(cw.trainingType)}</span>}
                                  {cw.source === 'strava' && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 flex items-center gap-1"><svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" /></svg>{cw.activityName || 'Strava'}</span>}
                                </div>
                                {cw.activityName && <p className="text-white text-sm font-medium mt-1">{cw.activityName}</p>}
                                {cw.notes && !cw.activityName && !cw.notes.startsWith?.('Kept as extra') && <p className="text-gray-400 text-sm mt-0.5">{cw.notes}</p>}
                                {(cw.averagePace || cw.duration || cw.avgHeartrate) && (
                                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                                    {cw.duration && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Dur</span> <span className="text-white font-medium">{cw.duration}</span></span>}
                                    {cw.averagePace && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Pace</span> <span className="text-white font-medium">{convertPace(cw.averagePace)}</span></span>}
                                    {cw.avgHeartrate && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">HR</span> <span className="text-red-400 font-medium">{cw.avgHeartrate}</span></span>}
                                    {cw.maxHeartrate && <span className="text-xs bg-primary/50 rounded px-2 py-1"><span className="text-gray-400">Max</span> <span className="text-red-400 font-medium">{cw.maxHeartrate}</span></span>}
                                  </div>
                                )}
                              </div>
                              {cw.miles != null && cw.miles > 0 && <span className="text-green-400 font-heading text-lg flex-shrink-0">{convertDist(cw.miles)}<span className="text-gray-300 text-xs ml-0.5">{distUnitShort}</span></span>}
                            </div>
                            {/* Comments on client workouts */}
                            {cw.completed && (
                              <div className="mt-2 pt-2 border-t border-white/5">
                                {(workoutComments[cw.id] || []).map(c => (
                                  <div key={c.id} className={`mb-1.5 ${c.isCoach ? 'bg-purple-500/5 border border-purple-500/10' : 'bg-primary/30 border border-white/5'} rounded-lg p-2`}>
                                    <div className="flex items-center gap-2 mb-0.5">
                                      <span className={`text-xs font-bold ${c.isCoach ? 'text-purple-400' : 'text-accent'}`}>{c.userName}</span>
                                      <span className="text-gray-400 text-xs">{new Date(c.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                                    </div>
                                    <p className="text-gray-300 text-xs">{c.message}</p>
                                  </div>
                                ))}
                                <div className="flex gap-2 mt-1.5">
                                  <input type="text" value={commentInput[cw.id] || ''} onChange={(e) => setCommentInput(prev => ({ ...prev, [cw.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') handleSendWorkoutComment(cw.id); }} className="flex-1 bg-primary/50 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="Add a comment on this workout..." />
                                  <button onClick={() => handleSendWorkoutComment(cw.id)} disabled={sendingComment === cw.id || !commentInput[cw.id]?.trim()} className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-1.5 px-3 rounded-lg text-xs disabled:opacity-50">{sendingComment === cw.id ? '...' : 'Send'}</button>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                        {/* Empty day (rest) — nothing programmed. Shown when not editing. */}
                        {isDayEmpty && !editingWeek && (
                          <div className="flex items-center gap-2 text-gray-500 text-xs py-1">
                            <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-green-500/15 text-green-400">Rest</span>
                            <span>No workout programmed for this day.</span>
                          </div>
                        )}
                        {/* Add workout to day button (edit mode) */}
                        {editingWeek && (
                          <button type="button" onClick={() => addWorkoutRow(day)} className="w-full border border-dashed border-accent/30 rounded-xl py-2 text-accent hover:text-white hover:border-accent/50 text-xs transition-colors flex items-center justify-center gap-1.5 mt-2">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                            Add workout to {day}
                          </button>
                        )}
                      </div>
                    )}
                      </div>
                    );
                    // While editing, each day accepts dropped workouts (in-person days refuse them).
                    return editingWeek ? (
                      <DroppableDay key={day} day={day} isEmpty={isDayEmpty} disabled={!!dayDropBlockedReason(day)} disabledLabel="In-person session day. Workouts can't be moved here." className="rounded-xl">
                        {dayCard}
                      </DroppableDay>
                    ) : dayCard;
                  })}
                </div>
                </DragDropProvider>
                <Toast message={flashNotice?.message || ''} type={flashNotice?.type || 'success'} isVisible={!!flashNotice} onDismiss={dismissFlashNotice} />
                {editingWeek && <div className="flex gap-3"><button onClick={handleSaveEditedWeek} disabled={savingEdit} className="bg-accent hover:bg-orange-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingEdit ? "Saving..." : "Save Changes"}</button><button onClick={() => { setEditingWeek(false); setEditedWorkouts({}); setEditDistanceUnits({}); setEditCrossTrainingStructures({}); }} className="border border-white/10 text-gray-400 hover:text-white py-2 px-6 rounded-lg text-sm">Cancel</button><button onClick={() => { if (selectedWeek) unpublishWeek(selectedWeek.weekId); }} className="border border-yellow-500/30 text-yellow-400 py-2 px-4 rounded-lg text-sm">Unpublish (move to drafts)</button>{adminWeekOffset > 0 && selectedWeek && !selectedWeek.workouts.some(w => w.completed) && (<button onClick={async () => { if (!selectedWeek) return; if (!confirm('Are you sure you want to permanently delete this entire week plan? This cannot be undone.')) return; try { const res = await fetch(`/api/weeks/${selectedWeek.weekId}`, { method: 'DELETE' }); if (res.ok) { const client = clients.find(c => c.id === selectedClient); if (client?.clientId) await fetchWeeks(client.clientId, true); setEditingWeek(false); } } catch (err) { console.error('Failed to delete week:', err); } }} className="border border-red-500/30 text-red-400 hover:text-red-300 py-2 px-4 rounded-lg text-sm">Delete Week</button>)}</div>}
                </>)}
              </div>
            )}

            {/* DRAFTS */}
            {clientTab === "drafts" && (
              <div className="space-y-4">
                <h3 className="font-heading text-lg uppercase text-white">Unpublished Week Plans</h3>
                <p className="text-gray-400 text-sm">These are hidden from {selectedClientData.name.split(" ")[0]}. Publish when ready.</p>
                {draftWeeks.length === 0 && <p className="text-gray-500 text-center py-8">No drafts. Create a new week to get started.</p>}
                {draftWeeks.map((week) => (
                  <div key={week.weekId} className="bg-primary/30 border border-yellow-500/20 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <div className="flex items-center gap-2"><h4 className="text-white font-medium">{week.dateRange}</h4><span className="text-xs px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-400">Draft</span></div>
                        <p className="text-gray-400 text-xs">{week.focus} &bull; {week.workouts.length} workouts &bull; <span className="text-white">{week.workouts.filter(w => w.type === 'run' || w.type === 'walk').reduce((s, w) => s + (w.miles != null && w.miles > 0 ? convertDist(w.miles, w.distanceUnit) : 0), 0).toFixed(2)} {distUnitShort}</span></p>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => publishWeek(week.weekId)} className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-4 rounded-lg text-xs">Publish</button>
                        <button onClick={() => handleEditDraft(week)} className="text-gray-400 hover:text-white text-xs border border-white/10 py-2 px-3 rounded-lg">Edit</button>
                        <button onClick={() => handleDeleteDraft(week.weekId)} disabled={deletingWeekId === week.weekId} className="text-red-400 hover:text-red-300 text-xs disabled:opacity-50">{deletingWeekId === week.weekId ? "Deleting..." : "Delete"}</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {week.workouts.map((w) => (
                        <div key={w.id} className="bg-primary/50 rounded p-2 text-center">
                          <p className="text-gray-300 text-xs">{w.day.slice(0,3)}</p>
                          <p className="text-white text-xs font-medium truncate">{w.title || getTypeLabel(w.type)}</p>
                          {formatProgrammedDistance(w) && <p className="text-accent text-xs">{formatProgrammedDistance(w)}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* CREATE WEEK */}
            {clientTab === "create" && (
              <div className="space-y-4">
                {/* Block if no active plan */}
                {!activePlan && !loadingPlan && (
                  <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-6 text-center">
                    <svg className="w-12 h-12 text-yellow-400 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
                    <h3 className="font-heading text-lg uppercase text-yellow-400 mb-2">No Active Plan</h3>
                    <p className="text-gray-300 text-sm mb-3">You need to create an active plan for {selectedClientData?.name.split(" ")[0]} before you can build weekly training.</p>
                    <p className="text-gray-400 text-xs mb-4">A plan defines the training period (start & end dates), goal, and payment terms. Weeks must fall within the plan dates.</p>
                    <button onClick={() => setClientTab("account")} className="bg-accent hover:bg-orange-700 text-white font-bold py-2 px-6 rounded-lg text-sm">Go to Account → Create Plan</button>
                  </div>
                )}
                {loadingPlan && (
                  <div className="text-center py-8"><p className="text-gray-400">Loading plan data...</p></div>
                )}
                {/* Show create form only when active plan exists */}
                {activePlan && (
                  <>
                <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-3 mb-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-green-400 text-xs font-heading uppercase">Active Plan: {activePlan.packageName || activePlan.goal || 'No goal set'}</p>
                      <p className="text-gray-400 text-xs">{fmtDateFull(activePlan.startDate)} — {fmtDateFull(activePlan.endDate)}{activePlan.packageName && activePlan.goal ? ` · ${activePlan.goal}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {activePlan.billingMode && activePlan.billingMode !== 'programming_only' && (
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${activePlan.billingMode === 'per_session' ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30' : 'bg-purple-500/20 text-purple-400 border border-purple-500/30'}`}>
                          {activePlan.billingMode === 'per_session' ? '🏋️ In-Person Only' : '📱+🏋️ Hybrid'}
                        </span>
                      )}
                      {/* Payment status: per_session shows session totals; others show plan totals */}
                      {activePlan.billingMode === 'per_session' ? (
                        clientSessionSummary && (
                          <p className="text-gray-400 text-xs">{fmtMoney(clientSessionSummary.totalPaid, 0)}/{fmtMoney(clientSessionSummary.totalOwed, 0)} paid</p>
                        )
                      ) : (
                        <p className="text-gray-400 text-xs">{fmtMoneyAuto(activePlan.paid)}/{fmtMoneyAuto(activePlan.owed)} paid</p>
                      )}
                    </div>
                  </div>
                  {/* In-person session summary */}
                  {(activePlan.billingMode === 'hybrid' || activePlan.billingMode === 'per_session') && clientSessionSummary && (
                    <div className="flex items-center gap-4 mt-1.5 border-t border-white/5 pt-1.5 flex-wrap">
                      <span className="text-xs text-gray-300">🏋️ <span className={`font-bold ${clientSessionSummary.remaining <= 3 ? 'text-red-400' : 'text-green-400'}`}>{clientSessionSummary.remaining}</span> sessions remaining</span>
                      <span className="text-xs text-gray-400">{clientSessionSummary.upcoming} upcoming scheduled</span>
                      {clientSessionSummary.scheduleText && <span className="text-xs text-blue-300/80">📅 {clientSessionSummary.scheduleText}</span>}
                    </div>
                  )}
                  {activePlan.billingMode === 'hybrid' && (
                    <p className="text-purple-300/70 text-xs mt-1.5">💡 In-person days below are auto-tagged from the schedule. Adjust any day's Remote/In-Person toggle as needed.</p>
                  )}
                  {activePlan.billingMode === 'per_session' && (
                    <p className="text-blue-300/70 text-xs mt-1.5">💡 In-person days are auto-set from the schedule. Other days default to rest — the client can still log their own activity.</p>
                  )}
                </div>
                <h3 ref={createWeekRef} className="font-heading text-lg uppercase text-white">{editingDraftId ? "Edit Week Plan" : "Create Week Plan"}</h3>
                <p className="text-gray-400 text-sm">{editingDraftId ? "Editing existing draft. Save to update." : "Save as a draft to review later, or publish directly to make it visible to your client."}</p>
                <p className="text-gray-300 text-xs"><span className="text-accent">*</span> Required fields: Week Date Range. At least one workout day should have a type selected.</p>

                {/* Autosave: offer back a plan that was in progress (closed tab, refresh, navigated away). */}
                {autosavedPlan && !editingDraftId && !weekPlanHasContent(weekPlan) && (
                  <div role="status" className="bg-accent/10 border border-accent/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <p className="text-white text-sm font-medium">You have an unsaved plan{autosavedPlan.weekPlan.dateRange ? ` for ${autosavedPlan.weekPlan.dateRange}` : ''}</p>
                      <p className="text-gray-300 text-xs mt-0.5">Autosaved {new Date(autosavedPlan.savedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })} on this device. Starting a new plan instead replaces it.</p>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={restoreWeekAutosave} className="bg-accent hover:bg-orange-700 text-white font-bold py-1.5 px-4 rounded-lg text-xs">Restore</button>
                      <button onClick={clearWeekAutosave} className="border border-white/10 text-gray-300 hover:text-white py-1.5 px-4 rounded-lg text-xs">Discard</button>
                    </div>
                  </div>
                )}
                {lastAutosavedAt && weekPlanHasContent(weekPlan) && (
                  <p className="text-gray-500 text-xs">Autosaved on this device at {lastAutosavedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
                )}
                {/* Program Banner — shows for clients with an assigned program */}
                {activePlan?.programTemplateId && (() => {
                  const prog = programTemplates.find(p => p.id === activePlan.programTemplateId);
                  if (!prog) return null;
                  const raceDate = activePlan.raceDate || activePlan.endDate;
                  const raceDateObj = new Date(raceDate + 'T00:00:00');
                  // Use selected week date if available, otherwise today
                  let referenceDate = new Date(); referenceDate.setHours(0, 0, 0, 0);
                  if (weekPlan.dateRange) {
                    const weekStartStr = weekPlan.dateRange.split(' - ')[0];
                    const parsed = new Date(weekStartStr + ', ' + new Date().getFullYear());
                    if (!isNaN(parsed.getTime())) {
                      parsed.setHours(0, 0, 0, 0);
                      if (parsed.getTime() < new Date().getTime() - 180 * 24 * 60 * 60 * 1000) {
                        parsed.setFullYear(parsed.getFullYear() + 1);
                      }
                      referenceDate = parsed;
                    }
                  }
                  const weeksOut = Math.max(0, Math.ceil((raceDateObj.getTime() - referenceDate.getTime()) / (7 * 24 * 60 * 60 * 1000)));
                  const currentWeekNumber = Math.max(1, Math.min(prog.data.totalWeeks, prog.data.totalWeeks - weeksOut + 1));
                  const raceDateFmt = raceDateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                  return (
                    <div className="bg-purple-500/10 border border-purple-500/30 rounded-lg p-3 flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-3">
                        <svg className="w-5 h-5 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                        <div>
                          <p className="text-purple-300 text-sm font-medium">{prog.name}</p>
                          <p className="text-gray-400 text-xs">Race: {raceDateFmt} · <span className="text-white font-bold">{weeksOut} weeks out</span> · Program week {currentWeekNumber} of {prog.data.totalWeeks}</p>
                        </div>
                      </div>
                      {currentWeekNumber <= prog.data.totalWeeks && (
                        <span className="bg-purple-500/20 border border-purple-500/30 text-purple-300 text-xs px-2 py-1 rounded-lg">Auto-loads Week {currentWeekNumber}</span>
                      )}
                    </div>
                  );
                })()}
                {/* Load from Week Template */}
                {weekTemplates.length > 0 && (
                  <div className="bg-secondary/30 border border-white/10 rounded-lg p-3">
                    <div className="relative" ref={weekTemplateDropdownRef}>
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400 text-xs font-heading uppercase whitespace-nowrap">Load Template:</span>
                        <div className="relative flex-1 max-w-sm">
                          <input
                            type="text"
                            value={weekTemplateSearch}
                            onChange={(e) => { setWeekTemplateSearch(e.target.value); setShowWeekTemplateDropdown(true); }}
                            onFocus={() => setShowWeekTemplateDropdown(true)}
                            className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent pl-8"
                            placeholder={`Search ${weekTemplates.length} week templates...`}
                          />
                          <svg className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                        </div>
                      </div>
                      {showWeekTemplateDropdown && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => { setShowWeekTemplateDropdown(false); setWeekTemplateSearch(""); }} />
                          <div className="absolute left-0 right-0 mt-2 z-50 bg-secondary border border-white/10 rounded-xl shadow-xl max-h-72 overflow-y-auto">
                            {filteredWeekTemplates.length === 0 ? (
                              <p className="text-gray-500 text-xs p-3">No templates match &ldquo;{weekTemplateSearch}&rdquo;</p>
                            ) : (
                              Object.entries(weekTemplatesByCategory).map(([category, temps]) => (
                                <div key={category}>
                                  <div className="sticky top-0 bg-secondary/95 backdrop-blur px-3 py-1.5 border-b border-white/5">
                                    <span className="text-gold text-xs font-heading uppercase">{category}</span>
                                    <span className="text-gray-600 text-xs ml-1">({temps.length})</span>
                                  </div>
                                  {temps.map((t) => {
                                    const normDays = (t.data.days || []).map((d: any) => d.workouts?.[0] ? { type: d.workouts[0].type } : { type: d.type || 'rest' });
                                    const runCount = normDays.filter((d: any) => d.type === 'run').length;
                                    const crossCount = normDays.filter((d: any) => d.type === 'cross').length;
                                    const restCount = normDays.filter((d: any) => d.type === 'rest').length;
                                    return (
                                      <button key={t.id} onClick={() => { loadWeekTemplate(t); setShowWeekTemplateDropdown(false); setWeekTemplateSearch(""); }} className="w-full text-left px-3 py-2.5 hover:bg-white/5 transition-colors border-b border-white/5 last:border-b-0">
                                        <div className="flex items-center justify-between">
                                          <span className="text-white text-sm font-medium">{t.name}</span>
                                          <span className="text-gray-500 text-xs">{runCount}R {crossCount > 0 ? `${crossCount}X ` : ''}{restCount}Rest</span>
                                        </div>
                                        {t.data.focus && <p className="text-gray-400 text-xs mt-0.5">Focus: {t.data.focus}</p>}
                                      </button>
                                    );
                                  })}
                                </div>
                              ))
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
                {/* AI Week Planner — DISABLED (cost savings) */}
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="relative">
                    <label className="text-gray-400 text-xs block mb-1">Week Date Range <span className="text-accent">*</span></label>
                    <button onClick={() => setShowWeekPicker(!showWeekPicker)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-left text-sm flex items-center justify-between hover:border-white/30"><span className={weekPlan.dateRange ? "text-white" : "text-gray-500"}>{weekPlan.dateRange || "Select a week..."}</span><svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg></button>
                    {showWeekPicker && (
                      <div className="absolute top-full left-0 mt-2 z-50 bg-secondary border border-white/10 rounded-xl p-4 shadow-2xl w-80">
                        <div className="flex items-center justify-between mb-3">
                          <button onClick={() => setPickerMonth(new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() - 1))} className="text-gray-400 hover:text-white"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg></button>
                          <span className="text-white text-sm">{pickerMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</span>
                          <button onClick={() => setPickerMonth(new Date(pickerMonth.getFullYear(), pickerMonth.getMonth() + 1))} className="text-gray-400 hover:text-white"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg></button>
                        </div>
                        <div className="grid grid-cols-7 gap-1 mb-1">{["M","T","W","T","F","S","S"].map((d,i) => <div key={i} className="text-center text-gray-300 text-xs py-1">{d}</div>)}</div>
                        {getWeeksInMonth(pickerMonth).map((week, wi) => { const monday = week[0]; const sunday = week[6]; const isSelected = selectedWeekStart && monday.getTime() === selectedWeekStart.getTime(); const weekDateRange = `${formatDate(monday)} - ${formatDate(sunday)}`; const clientData = clients.find(c => c.id === selectedClient); const existingWeek = clientData?.weeks.find(w => w.dateRange === weekDateRange); const weekStatus = existingWeek?.status || null; const today = new Date(); today.setHours(0, 0, 0, 0); const isCurrentWeek = monday <= today && sunday >= today; return (
                          <button key={wi} onClick={() => selectWeek(monday)} className={`w-full grid grid-cols-7 gap-1 rounded-lg py-1 transition-colors relative ${isSelected ? "bg-accent/20" : isCurrentWeek ? "bg-yellow-500/10 border border-yellow-500/30" : weekStatus ? "bg-white/3" : "hover:bg-white/5"}`}>
                            {week.map((day, di) => <div key={di} className={`text-center text-xs py-1 rounded ${day.getMonth() === pickerMonth.getMonth() ? (isSelected ? "text-accent font-bold" : isCurrentWeek ? "text-yellow-300" : "text-white") : "text-gray-600"}`}>{day.getDate()}</div>)}
                            {weekStatus === "published" && <span className="absolute right-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-green-400" title="Published" />}
                            {weekStatus === "draft" && <span className="absolute right-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-yellow-400" title="Draft" />}
                          </button>); })}
                        <div className="flex items-center gap-3 mt-2 justify-center flex-wrap">
                          <span className="flex items-center gap-1 text-xs text-gray-400"><span className="w-2 h-2 rounded-full bg-green-400 inline-block"></span>Published</span>
                          <span className="flex items-center gap-1 text-xs text-gray-400"><span className="w-2 h-2 rounded-full bg-yellow-400 inline-block"></span>Draft</span>
                          <span className="flex items-center gap-1 text-xs text-yellow-300"><span className="w-3 h-2 rounded border border-yellow-500/50 inline-block"></span>Current Week</span>
                          <span className="flex items-center gap-1 text-xs text-gray-400"><span className="w-2 h-2 rounded-full bg-transparent border border-gray-500 inline-block"></span>Empty</span>
                        </div>
                        <p className="text-gray-300 text-xs mt-1 text-center">Click a row to select Mon-Sun</p>
                      </div>
                    )}
                  </div>
                  <div><label className="text-gray-400 text-xs block mb-1">Week Focus</label><input type="text" value={weekPlan.focus} onChange={(e) => setWeekPlan({ ...weekPlan, focus: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Speed & Long Run" /></div>
                </div>
                {/* Week date validation warning */}
                {weekDateWarning && (
                  <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 flex items-start gap-3">
                    <svg className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
                    <p className="text-red-400 text-xs">{weekDateWarning}</p>
                  </div>
                )}
                {/* Nudge: per-session/hybrid client with a selected week but no scheduled sessions in it */}
                {selectedWeekStart && (activePlan?.billingMode === 'per_session' || activePlan?.billingMode === 'hybrid') && (() => {
                  // Build this week's dates (Mon–Sun) and check if any have a scheduled session
                  const weekHasSession = (() => {
                    for (let i = 0; i < 7; i++) {
                      const d = new Date(selectedWeekStart);
                      d.setDate(selectedWeekStart.getDate() + i);
                      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                      if (clientSessionDates.includes(dateStr)) return true;
                    }
                    return false;
                  })();
                  if (weekHasSession) return null;
                  return (
                    <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-3 flex items-start gap-3">
                      <svg className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      <div>
                        <p className="text-blue-400 text-xs font-medium">No in-person sessions scheduled this week</p>
                        <p className="text-gray-400 text-xs mt-0.5">This client has no sessions booked for {weekPlan.dateRange}. Set up their sessions in the <button onClick={() => setClientTab('sessions')} className="text-blue-400 underline hover:text-blue-300">Sessions tab</button> first, and their in-person days will auto-appear here. You can still program this week if you want.</p>
                      </div>
                    </div>
                  );
                })()}
                <div><label className="text-gold text-xs font-heading uppercase block mb-1">Weekly Message to Client</label><textarea value={weekPlan.coachMessage} onChange={(e) => setWeekPlan({ ...weekPlan, coachMessage: e.target.value })} className="w-full bg-primary/50 border border-gold/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold resize-none" rows={2} placeholder="Shown at top of client's plan when published..." /></div>

                {/* Mon-Sun */}
                <div className="space-y-3">
                  {weekPlan.days.map((day, i) => (
                    <div key={day.day} className={`bg-primary/30 border rounded-xl p-4 ${day.sessionType === 'in_person' ? 'border-blue-500/30' : 'border-white/5'} ${day.workouts[0]?.type === "rest" && day.workouts.length === 1 ? "opacity-70" : ""}`}>
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-white font-heading text-sm uppercase">{day.day}</span>
                          <span className="text-gray-400 text-xs">({day.workouts.length} workout{day.workouts.length > 1 ? 's' : ''})</span>
                          {/* Per-session: show in-person badge on scheduled days (shows BEFORE programming) */}
                          {activePlan?.billingMode === 'per_session' && day.sessionType === 'in_person' && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">🏋️ In-Person Session</span>
                          )}
                          {/* Hybrid: show current status badge next to day name */}
                          {activePlan?.billingMode === 'hybrid' && (
                            <span className={`text-xs px-1.5 py-0.5 rounded border ${day.sessionType === 'in_person' ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-white/5 text-gray-400 border-white/10'}`}>
                              {day.sessionType === 'in_person' ? '🏋️ In-Person' : '📱 Remote'}
                            </span>
                          )}
                          {/* Conflict: an in-person session is scheduled on a day the program marks as Rest */}
                          {(day as any).sessionConflict && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/40" title="You have an in-person session scheduled on a rest day. Kept as a remote rest day — review the schedule in the Sessions tab or change this day's workout.">
                              ⚠️ Session scheduled on a rest day
                            </span>
                          )}
                        </div>
                        {/* Hybrid: show toggle button (works even before a workout type is selected) */}
                        {activePlan?.billingMode === 'hybrid' && (
                          <button
                            onClick={() => {
                              const updated = [...weekPlan.days];
                              const next = day.sessionType === 'in_person' ? 'remote' as const : 'in_person' as const;
                              // reconcileRestInPerson keeps a rest day from becoming in-person
                              // (it will flag a conflict instead) and clears the flag otherwise.
                              updated[i] = reconcileRestInPerson({ ...updated[i], sessionType: next });
                              setWeekPlan({ ...weekPlan, days: updated });
                            }}
                            className={`text-xs px-2 py-1 rounded-lg font-medium transition-colors ${day.sessionType === 'in_person' ? 'bg-blue-500/20 text-blue-400 border border-blue-500/40' : 'bg-white/5 text-gray-400 border border-white/10 hover:text-white hover:border-white/30'}`}
                          >
                            {day.sessionType === 'in_person' ? 'Switch to Remote' : 'Switch to In-Person'}
                          </button>
                        )}
                      </div>
                      {/* Workouts for this day */}
                      {day.workouts.map((wo, wi) => (
                        <div key={wi} className={`${wi > 0 ? "mt-3 pt-3 border-t border-white/5" : ""}`}>
                          <div className="flex items-center gap-3">
                            {day.workouts.length > 1 && <span className="text-gray-400 text-xs w-4">{wi + 1}.</span>}
                            <select value={wo.type || ""} onChange={(e) => { const newType = e.target.value; updateDayPlan(i, wi, "type", newType); if (newType === "rest") { updateDayPlan(i, wi, "trainingType", "Rest"); updateDayPlan(i, wi, "title", ""); updateDayPlan(i, wi, "miles", ""); updateDayPlan(i, wi, "description", ""); updateDayPlan(i, wi, "paceTarget", ""); } else { updateDayPlan(i, wi, "trainingType", ""); updateDayPlan(i, wi, "title", ""); updateDayPlan(i, wi, "miles", ""); updateDayPlan(i, wi, "description", ""); updateDayPlan(i, wi, "paceTarget", ""); } }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                              <option value="" disabled>Type</option>{workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                            </select>
                            {wo.type === "rest" && <span className="text-green-400 text-xs">Rest Day</span>}
                            {wo.type === "run" && (
                              <>
                                <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                  <option value="" disabled>Run Type *</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals (Run/Walk)</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed - Road</option><option value="SpeedTrack">Speed - Track</option><option value="Trail">Trail</option>
                                </select>
                                <div className="flex items-center gap-1">
                                  <span className={`w-14 bg-primary/30 border border-white/5 rounded px-2 py-1 text-xs text-center ${wo.miles ? 'text-white' : 'text-gray-500'}`}>{wo.miles || (((wo as any).structure?.blocks?.some((b: any) => b.work?.type === 'time') || (wo as any).structure?.warmUp?.type === 'time') ? 'Time' : '—')}</span>
                                  <button type="button" onClick={() => handleToggleDistanceUnit(i, wi)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-xs font-bold hover:border-accent"><span className={wo.distanceUnit === "km" ? "text-accent" : "text-white"}>{wo.distanceUnit === "km" ? "km" : "mi"}</span></button>
                                  {(() => { const paceDisplay = getPaceRangeFromStructure((wo as any).structure, wo.distanceUnit === "km" ? "km" : "mi"); return paceDisplay ? <span className="text-accent text-xs px-2 py-1 bg-primary/30 border border-accent/20 rounded">{paceDisplay}</span> : null; })()}
                                </div>
                              </>
                            )}
                            {wo.type === "walk" && (
                              <>
                                <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                  <option value="" disabled>Walk Type *</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                                </select>
                                <div className="flex items-center gap-1">
                                  <input type="text" value={wo.miles} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) updateDayPlan(i, wi, "miles", v); }} className={`w-14 bg-primary/50 border rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.miles ? "border-accent/50" : "border-white/10"}`} placeholder="Dist *" />
                                  <button type="button" onClick={() => handleToggleDistanceUnit(i, wi)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-xs font-bold hover:border-accent"><span className={wo.distanceUnit === "km" ? "text-accent" : "text-white"}>{wo.distanceUnit === "km" ? "km" : "mi"}</span></button>
                                  <input type="text" value={wo.paceTarget} onChange={(e) => updateDayPlan(i, wi, "paceTarget", e.target.value)} className="w-20 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder={`Pace /${wo.distanceUnit === "km" ? "km" : "mi"}`} />
                                </div>
                              </>
                            )}
                            {wo.type === "stretching" && (
                              <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                <option value="" disabled>Type *</option><option value="DynamicWarmUp">Dynamic Warm-Up</option><option value="FoamRoll">Foam Roll</option><option value="JointMobility">Joint Mobility</option><option value="Recovery">Recovery</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                              </select>
                            )}
                            {wo.type === "strength" && (
                              <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                <option value="" disabled>Type *</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                              </select>
                            )}
                            {wo.type === "hiit" && (
                              <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                <option value="" disabled>Type *</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                              </select>
                            )}
                            {wo.type === "swimming" && (
                              <>
                                <select value={wo.trainingType || ""} onChange={(e) => updateDayPlan(i, wi, "trainingType", e.target.value)} className={`bg-primary/50 border rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.trainingType ? "border-accent/50" : "border-white/10"}`}>
                                  <option value="" disabled>Type *</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                </select>
                                <div className="flex items-center gap-1">
                                  <input type="text" value={wo.miles} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) updateDayPlan(i, wi, "miles", v); }} className={`w-16 bg-primary/50 border rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent ${!wo.miles ? "border-accent/50" : "border-white/10"}`} placeholder="Meters" />
                                  <span className="text-gray-400 text-xs">m</span>
                                </div>
                              </>
                            )}
                            {day.workouts.length > 1 && <button type="button" onClick={() => removeWorkoutFromDay(i, wi)} className="text-red-400 hover:text-red-300 text-xs ml-auto">Remove</button>}
                          </div>
                          {wo.type === "run" && (
                            <>
                              <StructuredRunBuilder
                                structure={(wo as any).structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                distanceUnit={wo.distanceUnit || adminDistanceUnit}
                                onChange={(structure) => {
                                  const updated = [...weekPlan.days];
                                  const workouts = [...updated[i].workouts];
                                  (workouts[wi] as any).structure = structure;
                                  // Auto-calculate distance in the workout's unit
                                  const woUnit = (workouts[wi] as any).distanceUnit || adminDistanceUnit;
                                  const autoValue = calculateTotalDistance(structure, woUnit);
                                  if (autoValue > 0) {
                                    (workouts[wi] as any).miles = autoValue.toString();
                                  } else {
                                    // Clear miles when structure is entirely time-based (no calculable distance)
                                    (workouts[wi] as any).miles = "";
                                  }
                                  updated[i] = { ...updated[i], workouts };
                                  setWeekPlan({ ...weekPlan, days: updated });
                                }}
                              />
                              <div className="mt-2">
                                <input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (free text — e.g. Keep effort controlled, Stay conversational, Run by feel)" />
                              </div>
                            </>
                          )}
                          {wo.type === "walk" && (<div className="grid md:grid-cols-2 gap-2 mt-2"><input type="text" value={wo.title} onChange={(e) => updateDayPlan(i, wi, "title", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /><input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" /></div>)}
                          {wo.type === "cross" && (<><div className="mt-2"><input type="text" value={wo.title} onChange={(e) => updateDayPlan(i, wi, "title", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div><StructuredCrossTrainingBuilder structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }} weightUnit={adminWeightUnit} exerciseLibrary={exerciseLibrary} workoutType="cross" onChange={(crossTrainingStructure) => { const updated = [...weekPlan.days]; const workouts = [...updated[i].workouts]; (workouts[wi] as any).crossTrainingStructure = crossTrainingStructure; const desc = formatCrossTrainingForDisplay(crossTrainingStructure); (workouts[wi] as any).description = desc; updated[i] = { ...updated[i], workouts }; setWeekPlan({ ...weekPlan, days: updated }); }} /><div className="mt-2"><input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional — e.g. Focus on form, Increase weight if comfortable)" /></div></>)}
                          {(wo.type === "strength" || wo.type === "hiit" || wo.type === "stretching") && (<><div className="mt-2"><input type="text" value={wo.title} onChange={(e) => updateDayPlan(i, wi, "title", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div><StructuredCrossTrainingBuilder structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }} weightUnit={adminWeightUnit} exerciseLibrary={exerciseLibrary} workoutType={wo.type} showRounds={wo.type === "hiit"} hiitSubtype={wo.type === "hiit" ? wo.trainingType : undefined} onChange={(crossTrainingStructure) => { const updated = [...weekPlan.days]; const workouts = [...updated[i].workouts]; (workouts[wi] as any).crossTrainingStructure = crossTrainingStructure; const desc = formatCrossTrainingForDisplay(crossTrainingStructure); (workouts[wi] as any).description = desc; updated[i] = { ...updated[i], workouts }; setWeekPlan({ ...weekPlan, days: updated }); }} /><div className="mt-2"><input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div></>)}
                          {wo.type === "swimming" && (<div className="grid md:grid-cols-2 gap-2 mt-2"><input type="text" value={wo.title} onChange={(e) => updateDayPlan(i, wi, "title", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title (e.g. 10x100m sprints)" /><input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" /><textarea value={wo.description} onChange={(e) => updateDayPlan(i, wi, "description", e.target.value)} className="md:col-span-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" /></div>)}
                          {wo.type === "cycling" && (<textarea value={wo.description} onChange={(e) => updateDayPlan(i, wi, "description", e.target.value)} className="w-full mt-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} placeholder="Full workout details..." />)}
                          {wo.type === "rest" && <div className="mt-2"><input type="text" value={wo.coachNotes} onChange={(e) => updateDayPlan(i, wi, "coachNotes", e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>}
                        </div>
                      ))}
                      {/* Add another workout + template actions */}
                      <div className="flex items-center gap-3 mt-3 pt-2 border-t border-white/5">
                        <button type="button" onClick={() => addWorkoutToDay(i)} className="text-accent text-xs hover:underline">+ Add another workout</button>
                        {dayTemplates.length > 0 && (
                          <div className="relative">
                            <button type="button" onClick={() => setShowLoadDayTemplate(showLoadDayTemplate === i ? null : i)} className="text-gray-500 hover:text-white text-xs flex items-center gap-1"><svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>Load Template</button>
                            {showLoadDayTemplate === i && (
                              <>
                                <div className="fixed inset-0 z-40" onClick={() => { setShowLoadDayTemplate(null); setDayTemplateSearch(""); }} />
                                <div className="absolute bottom-full left-0 mb-2 z-50 bg-secondary border border-white/10 rounded-xl shadow-xl min-w-64 max-h-72 flex flex-col">
                                  <div className="p-2 border-b border-white/5">
                                    <div className="relative">
                                      <input
                                        type="text"
                                        value={dayTemplateSearch}
                                        onChange={(e) => setDayTemplateSearch(e.target.value)}
                                        autoFocus
                                        className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent pl-7"
                                        placeholder={`Search ${dayTemplates.length} day templates...`}
                                      />
                                      <svg className="absolute left-2 top-2 w-3 h-3 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                                    </div>
                                  </div>
                                  <div className="overflow-y-auto flex-1">
                                    {(() => {
                                      const filtered = dayTemplates.filter(t => {
                                        if (!dayTemplateSearch.trim()) return true;
                                        const s = dayTemplateSearch.toLowerCase();
                                        return t.name.toLowerCase().includes(s) || (t.category || '').toLowerCase().includes(s) || (t.data.type || '').toLowerCase().includes(s) || (t.data.trainingType || '').toLowerCase().includes(s);
                                      });
                                      const grouped = filtered.reduce((acc, t) => { const cat = t.category || 'Uncategorized'; if (!acc[cat]) acc[cat] = []; acc[cat].push(t); return acc; }, {} as Record<string, typeof dayTemplates>);
                                      if (filtered.length === 0) return <p className="text-gray-500 text-xs p-3">No templates match &ldquo;{dayTemplateSearch}&rdquo;</p>;
                                      return Object.entries(grouped).map(([cat, temps]: [string, typeof dayTemplates]) => (
                                        <div key={cat}>
                                          <div className="sticky top-0 bg-secondary/95 backdrop-blur px-3 py-1 border-b border-white/5">
                                            <span className="text-gold text-[10px] font-heading uppercase">{cat}</span>
                                          </div>
                                          {temps.map((t) => (
                                            <button key={t.id} type="button" onClick={() => { loadDayTemplate(i, t); setDayTemplateSearch(""); }} className="w-full text-left px-3 py-2 hover:bg-white/5 transition-colors border-b border-white/5 last:border-b-0">
                                              <div className="flex items-center justify-between">
                                                <span className="text-white text-xs font-medium">{t.name}</span>
                                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${getTypeBadge(t.data.type || 'rest')}`}>{getTypeLabel(t.data.type || 'rest')}</span>
                                              </div>
                                              {t.data.title && <p className="text-gray-400 text-[10px] mt-0.5 truncate">{t.data.title}</p>}
                                            </button>
                                          ))}
                                        </div>
                                      ));
                                    })()}
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                        {day.workouts[0]?.type !== "rest" && day.workouts[0]?.title && (
                          showSaveDayTemplate === i ? (
                            <div className="flex items-center gap-2">
                              <input type="text" value={templateName} onChange={(e) => setTemplateName(e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs w-32 focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Template name" />
                              <input type="text" value={templateCategory} onChange={(e) => setTemplateCategory(e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs w-24 focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Category" />
                              <button type="button" onClick={() => handleSaveDayTemplate(i)} disabled={!templateName.trim() || savingTemplate} className="text-green-400 text-xs hover:text-green-300 disabled:opacity-50">{savingTemplate ? "..." : "Save"}</button>
                              <button type="button" onClick={() => { setShowSaveDayTemplate(null); setTemplateName(""); setTemplateCategory(""); }} className="text-gray-300 text-xs hover:text-white">Cancel</button>
                            </div>
                          ) : (
                            <button type="button" onClick={() => { setShowSaveDayTemplate(i); setTemplateName(day.workouts[0]?.title || `${day.day} ${day.workouts[0]?.trainingType || day.workouts[0]?.type}`); }} className="text-gray-500 hover:text-gold text-xs flex items-center gap-1"><svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>Save as Template</button>
                          )
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {/* Weekly Mileage Total */}
                <div className="bg-primary/30 border border-white/5 rounded-lg p-3 flex items-center justify-between">
                  <span className="text-gray-400 text-sm">Weekly Mileage Total:</span>
                  <span className="text-accent font-heading text-lg">{sumProgrammedMileage(weekPlan.days.flatMap(day => day.workouts)).toFixed(2)} {distUnitShort}</span>
                </div>
                <div className="flex gap-3 flex-wrap items-center"><button onClick={() => handleSaveWeek("draft")} disabled={savingWeek || !!weekDateWarning || !weekPlan.dateRange} className="bg-accent hover:bg-orange-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed">{savingWeek ? "Saving..." : "Save as Draft"}</button><button onClick={() => handleSaveWeek("published")} disabled={savingWeek || !!weekDateWarning || !weekPlan.dateRange} className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed">{savingWeek ? "Saving..." : "Save & Publish"}</button><button type="button" onClick={() => { setShowSaveWeekTemplate(true); setTimeout(() => saveTemplateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100); }} className="border border-gold/30 text-gold hover:bg-gold/10 font-bold py-2 px-4 rounded-lg text-sm">Save as Template</button><button type="button" onClick={() => { setWeekPlan({ dateRange: "", focus: "", coachMessage: "", days: [ { day: "Monday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Tuesday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Wednesday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Thursday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Friday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Saturday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] }, { day: "Sunday", sessionType: "remote", sessionConflict: false, workouts: [{ type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: "mi" }] } ] }); clearWeekAutosave(); setSelectedWeekStart(null); setEditingDraftId(null); setWeekDateWarning(""); setClientTab("plan"); }} className="text-gray-400 hover:text-white text-sm ml-2">Cancel</button></div>
                {!weekPlan.dateRange && <p className="text-accent text-xs mt-2">Select a week date range to save.</p>}
                {/* Save Week Template Dialog */}
                {showSaveWeekTemplate && (
                  <div ref={saveTemplateRef} className="bg-gold/5 border border-gold/20 rounded-lg p-4 mt-3">
                    <p className="text-gold text-xs font-heading uppercase mb-3">Save Week as Template</p>
                    <p className="text-gray-400 text-xs mb-3">This saves the current week layout (workouts, focus, coach message) as a reusable template. You can load it for any client in the future.</p>
                    <div className="grid md:grid-cols-2 gap-3 mb-3">
                      <div><label className="text-gray-400 text-xs block mb-1">Template Name *</label><input type="text" value={templateName} onChange={(e) => setTemplateName(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold" placeholder="e.g. 5K Base Week 3" /></div>
                      <div><label className="text-gray-400 text-xs block mb-1">Category (optional)</label><input type="text" value={templateCategory} onChange={(e) => setTemplateCategory(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold" placeholder="e.g. Base Building, Race Prep, Recovery" /></div>
                    </div>
                    <div className="flex gap-3">
                      <button onClick={handleSaveWeekTemplate} disabled={!templateName.trim() || savingTemplate} className="bg-gold hover:bg-yellow-600 text-primary font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingTemplate ? "Saving..." : "Save Template"}</button>
                      <button onClick={() => { setShowSaveWeekTemplate(false); setTemplateName(""); setTemplateCategory(""); }} className="text-gray-400 text-sm">Cancel</button>
                    </div>
                  </div>
                )}
                </>
                )}
              </div>
            )}

            {/* MESSAGES - Chat Style */}
            {clientTab === "messages" && (
              <div className="flex flex-col flex-1 min-h-0 bg-secondary/20 border border-white/10 rounded-2xl overflow-hidden">
                {/* Chat Header */}
                <div className="px-5 py-3 border-b border-white/10 bg-secondary/50">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center overflow-hidden">
                      {(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl) ? (
                        <img src={(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl)!} alt={selectedClientData.name} className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="text-white text-xs font-bold">{selectedClientData.name.charAt(0)}</span>
                      )}
                    </div>
                    <div><p className="text-white text-sm font-medium">{selectedClientData.name}</p><p className="text-gray-300 text-xs">{selectedClientData.goal || "No active plan"}</p></div>
                  </div>
                </div>

                {/* Messages Area - scrollable */}
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
                  {adminMessages.length === 0 && (
                    <div className="text-center py-12 text-gray-500">
                      <p className="text-sm">No messages yet.</p>
                      <p className="text-xs mt-1">Start the conversation below!</p>
                    </div>
                  )}
                  {adminMessages.map((msg) => (
                    <div key={msg.id} className={`flex items-end gap-2 ${msg.from === "crystal" ? "justify-end" : "justify-start"}`}>
                      {/* Client avatar — left side */}
                      {msg.from !== "crystal" && (
                        <div className="w-7 h-7 rounded-full bg-secondary flex items-center justify-center flex-shrink-0 overflow-hidden">
                          {msg.fromAvatarUrl ? (
                            <img src={msg.fromAvatarUrl} alt={selectedClientData.name} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" />
                          ) : (selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl) ? (
                            <img src={(selectedClientData.avatarUrl || selectedClientData.stravaProfileUrl)!} alt={selectedClientData.name} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" />
                          ) : (
                            <span className="text-white text-[10px] font-bold">{selectedClientData.name.charAt(0)}</span>
                          )}
                        </div>
                      )}
                      <div className={`max-w-[75%] ${msg.from === "crystal" ? "bg-accent rounded-2xl rounded-br-md" : "bg-secondary/80 border border-white/10 rounded-2xl rounded-bl-md"} px-4 py-2.5`}>
                        {msg.from === "crystal" && msg.fromName && (
                          <p className="text-white/70 text-[10px] font-medium mb-0.5">{msg.fromName}</p>
                        )}
                        <p className={`text-sm ${msg.from === "crystal" ? "text-white" : "text-gray-200"}`}>{msg.message}</p>
                        <p className={`text-xs mt-1 ${msg.from === "crystal" ? "text-white/60" : "text-gray-500"}`}>{msg.date}</p>
                      </div>
                      {/* Coach avatar — right side */}
                      {msg.from === "crystal" && (
                        <div className="w-7 h-7 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center flex-shrink-0 overflow-hidden">
                          {msg.fromAvatarUrl ? (
                            <img src={msg.fromAvatarUrl} alt={msg.fromName || 'Coach'} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" />
                          ) : (
                            <span className="text-accent text-[10px] font-bold">{(msg.fromName || 'C').charAt(0)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  <div ref={adminMessagesEndRef} />
                </div>

                {/* Input Area - fixed at bottom */}
                <div className="px-4 py-3 pb-12 border-t border-white/10 bg-secondary/50">
                  <div className="flex items-end gap-3">
                    <textarea
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendAdminMessage(); } }}
                      className="flex-1 bg-primary/50 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none max-h-32"
                      rows={1}
                      placeholder={`Message ${selectedClientData.name.split(" ")[0]}...`}
                    />
                    <button
                      onClick={handleSendAdminMessage}
                      disabled={sendingAdminMessage || !newMessage.trim()}
                      className="bg-accent hover:bg-orange-700 text-white p-2.5 rounded-xl disabled:opacity-30 transition-colors flex-shrink-0"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* STATS */}
            {clientTab === "stats" && (
              <ClientStatsTab clientId={selectedClientData.clientId} distanceUnit={adminDistanceUnit} />
            )}

            {/* SESSIONS */}
            {clientTab === "sessions" && (
              <SessionsTab
                clientId={selectedClientData.clientId || selectedClientData.id}
                clientName={selectedClientData.name}
                onSessionsChange={() => { if (selectedClientData.clientId) refreshActivePlanAndSessions(selectedClientData.clientId); }}
                programTemplateName={activePlan?.programTemplateId ? (programTemplates.find(p => p.id === activePlan.programTemplateId)?.name ?? null) : null}
                programTemplateData={activePlan?.programTemplateId ? (programTemplates.find(p => p.id === activePlan.programTemplateId)?.data ?? null) : null}
              />
            )}

            {/* ASSESSMENT */}
            {clientTab === "assessment" && (
              <AssessmentTab
                clientId={selectedClientData.clientId || selectedClientData.id}
                clientName={selectedClientData.name}
                gender={selectedClientData.gender}
              />
            )}

            {/* ACCOUNT */}
            {clientTab === "account" && (
              <AccountTab 
                clientData={selectedClientData} 
                onSave={() => fetchClients()} 
                onPlanChange={() => { if (selectedClientData.clientId) refreshActivePlanAndSessions(selectedClientData.clientId); }}
                onArchive={() => handleArchiveClient(selectedClientData.id)}
                onDelete={async () => {
                  try {
                    const res = await fetch(`/api/clients/${selectedClientData.id}`, { method: 'DELETE' });
                    if (res.ok) {
                      fetchClients();
                      setSelectedClient(null);
                    }
                  } catch (err) {
                    console.error('Failed to delete client:', err);
                  }
                }}
                dateFormat={adminDateFormat}
                programTemplates={programTemplates}
              />
            )}
          </div>
          </div>
        ) : (
          /* COACH DASHBOARD or SETTINGS */
          <div className="p-6 space-y-6">
            {showNotificationSettings ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-2xl uppercase text-white">Account Preferences</h2>
                </div>

                <p className="text-gray-400 text-sm">Choose how often you want to be notified for each type of activity. Changes save automatically.</p>

                {/* Connect Stripe to get paid */}
                <StripeConnectCard />
                {/* Account currency */}
                <CurrencyCard canEdit={myCoachLevel !== "coach"} />

                {/* Coach Profile Photo */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-4">Your Profile Photo</h3>
                  <p className="text-gray-300 text-xs mb-4">This photo appears next to your messages and in your clients&apos; dashboards.</p>
                  <AvatarUpload
                    currentAvatarUrl={adminAvatarUrl}
                    userName={loggedInUser}
                    size="lg"
                    onUploadComplete={(url) => setAdminAvatarUrl(url)}
                    onRemove={() => setAdminAvatarUrl(null)}
                  />
                </div>

                <div className="bg-primary/30 border border-white/5 rounded-lg p-3 mb-2">
                  <p className="text-gray-400 text-xs"><strong className="text-white">Immediately</strong> — You get an individual email each time any client triggers this event.</p>
                  <p className="text-gray-400 text-xs mt-1"><strong className="text-white">Off</strong> — No emails. You&apos;ll only see this activity when you log in to the dashboard.</p>
                </div>

                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6 space-y-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400">Workout Activity</h3>

                  <div className="bg-primary/30 border border-white/5 rounded-lg p-4">
                    <div className="flex items-center gap-2 mb-1"><span className="text-green-400">&#10003;</span><p className="text-white text-sm font-medium">Client completes a workout</p></div>
                    <p className="text-gray-300 text-xs mb-3">Get an email each time any client completes a workout with their effort, miles, pace, and notes</p>
                    <div className="flex gap-2">
                      <button onClick={() => updateNotifSetting("workoutCompleted", "immediate")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).workoutCompleted === "immediate" ? "bg-green-500/20 border border-green-500/40 text-green-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Immediately</button>
                      <button onClick={() => updateNotifSetting("workoutCompleted", "off")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).workoutCompleted === "off" ? "bg-green-500/20 border border-green-500/40 text-green-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Off</button>
                    </div>
                  </div>

                  <div className="bg-primary/30 border border-white/5 rounded-lg p-4">
                    <div className="flex items-center gap-2 mb-1"><span className="text-red-400">&#10007;</span><p className="text-white text-sm font-medium">Client skips a workout</p></div>
                    <p className="text-gray-300 text-xs mb-3">Get an email each time any client skips a workout with their reason</p>
                    <div className="flex gap-2">
                      <button onClick={() => updateNotifSetting("workoutSkipped", "immediate")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).workoutSkipped === "immediate" ? "bg-red-500/20 border border-red-500/40 text-red-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Immediately</button>
                      <button onClick={() => updateNotifSetting("workoutSkipped", "off")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).workoutSkipped === "off" ? "bg-red-500/20 border border-red-500/40 text-red-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Off</button>
                    </div>
                  </div>


                </div>

                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6 space-y-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400">Messages</h3>

                  <div className="bg-primary/30 border border-white/5 rounded-lg p-4">
                    <div className="flex items-center gap-2 mb-1"><span className="text-accent">&#9993;</span><p className="text-white text-sm font-medium">Client sends you a message</p></div>
                    <p className="text-gray-300 text-xs mb-3">Get an email each time a client sends you a message</p>
                    <div className="flex gap-2">
                      <button onClick={() => updateNotifSetting("clientMessage", "immediate")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).clientMessage === "immediate" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Immediately</button>
                      <button onClick={() => updateNotifSetting("clientMessage", "off")} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${(notifications as any).clientMessage === "off" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Off</button>
                    </div>
                  </div>
                </div>

                {/* Distance Unit Preference */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Distance Unit</h3>
                  <p className="text-gray-300 text-xs mb-4">Choose how distances are displayed across your dashboard when viewing clients.</p>
                  <div className="flex gap-2">
                    <button onClick={() => { setAdminDistanceUnit("mi"); saveAdminNotifPrefs(notifications, undefined, "mi"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminDistanceUnit === "mi" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Miles (mi)</button>
                    <button onClick={() => { setAdminDistanceUnit("km"); saveAdminNotifPrefs(notifications, undefined, "km"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminDistanceUnit === "km" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Kilometers (km)</button>
                  </div>
                </div>

                {/* Weight Unit Preference */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Weight Unit</h3>
                  <p className="text-gray-300 text-xs mb-4">Choose the default weight unit for cross-training exercises.</p>
                  <div className="flex gap-2">
                    <button onClick={() => { setAdminWeightUnit("kg"); saveAdminNotifPrefs(notifications, undefined, undefined, undefined, undefined, "kg"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminWeightUnit === "kg" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Kilograms (kg)</button>
                    <button onClick={() => { setAdminWeightUnit("lbs"); saveAdminNotifPrefs(notifications, undefined, undefined, undefined, undefined, "lbs"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminWeightUnit === "lbs" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Pounds (lbs)</button>
                  </div>
                </div>

                {/* Date Format Preference */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Date Format</h3>
                  <p className="text-gray-300 text-xs mb-4">Choose how dates are displayed across the platform.</p>
                  <div className="flex gap-2">
                    <button onClick={() => { setAdminDateFormat("MM/DD/YYYY"); saveAdminNotifPrefs(notifications, undefined, undefined, undefined, "MM/DD/YYYY"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminDateFormat === "MM/DD/YYYY" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}><span>June 23, 2026</span><br/><span className="text-xs opacity-60">Month first</span></button>
                    <button onClick={() => { setAdminDateFormat("DD/MM/YYYY"); saveAdminNotifPrefs(notifications, undefined, undefined, undefined, "DD/MM/YYYY"); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminDateFormat === "DD/MM/YYYY" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}><span>23 June 2026</span><br/><span className="text-xs opacity-60">Day first</span></button>
                  </div>
                </div>

                {/* Default Week View Preference */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Default Week View</h3>
                  <p className="text-gray-300 text-xs mb-4">Choose whether day blocks start expanded or collapsed when viewing a published week.</p>
                  <div className="flex gap-2">
                    <button onClick={() => { setAdminDefaultExpanded(true); setAdminExpandedDays({}); saveAdminNotifPrefs(notifications, undefined, undefined, true); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${adminDefaultExpanded ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Expanded</button>
                    <button onClick={() => { setAdminDefaultExpanded(false); setAdminExpandedDays({}); saveAdminNotifPrefs(notifications, undefined, undefined, false); }} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${!adminDefaultExpanded ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Collapsed</button>
                  </div>
                </div>

                {/* Session Management Settings */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6 space-y-5">
                  <div>
                    <h3 className="font-heading text-sm uppercase text-gray-400 mb-1">In-Person Session Defaults</h3>
                    <p className="text-gray-300 text-xs">These defaults are used when sessions are auto-created from the week builder. You can override per-session.</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-gray-400 text-xs block mb-1">Default Session Time</label>
                      <input
                        type="time"
                        value={adminDefaultSessionTime}
                        onChange={(e) => { setAdminDefaultSessionTime(e.target.value); saveSessionSettings({ defaultSessionTime: e.target.value }); }}
                        className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="text-gray-400 text-xs block mb-1">Default Duration</label>
                      <select
                        value={adminDefaultSessionDuration}
                        onChange={(e) => { const v = parseInt(e.target.value); setAdminDefaultSessionDuration(v); saveSessionSettings({ defaultSessionDuration: v }); }}
                        className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-accent"
                      >
                        <option value={30}>30 minutes</option>
                        <option value={45}>45 minutes</option>
                        <option value={60}>60 minutes</option>
                        <option value={75}>75 minutes</option>
                        <option value={90}>90 minutes</option>
                        <option value={120}>120 minutes</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-gray-400 text-xs block mb-1">Default Location</label>
                    <input
                      type="text"
                      value={adminDefaultSessionLocation}
                      onChange={(e) => setAdminDefaultSessionLocation(e.target.value)}
                      onBlur={() => saveSessionSettings({ defaultSessionLocation: adminDefaultSessionLocation })}
                      className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-accent"
                      placeholder="e.g. Main Street Gym, Studio B"
                    />
                  </div>

                  <div>
                    <label className="text-gray-400 text-xs block mb-1">Low Balance Alert Threshold</label>
                    <p className="text-gray-500 text-xs mb-2">Send client a &quot;low balance&quot; email when they have this many sessions or fewer remaining.</p>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={adminLowBalanceThreshold}
                      onChange={(e) => { const v = parseInt(e.target.value) || 3; setAdminLowBalanceThreshold(v); saveSessionSettings({ lowBalanceThreshold: v }); }}
                      className="w-24 bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-accent"
                    />
                    <span className="text-gray-400 text-xs ml-2">sessions remaining</span>
                  </div>
                </div>

                {/* Appearance / Theme */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Appearance</h3>
                  <p className="text-gray-300 text-xs mb-4">Switch between dark and light mode.</p>
                  <div className="flex gap-2">
                    <button onClick={() => adminSetTheme("dark")} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${adminTheme === "dark" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>
                      Dark
                    </button>
                    <button onClick={() => adminSetTheme("light")} className={`flex-1 py-2.5 px-3 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${adminTheme === "light" ? "bg-accent/20 border border-accent/40 text-accent" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
                      Light
                    </button>
                  </div>
                </div>

                {/* Email Destination - Removed: emails now auto-send to all assigned coaches */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Email Notifications</h3>
                  <p className="text-gray-300 text-xs">Notification emails are automatically sent to all coaches assigned to a client (primary and secondary). Clients can turn off specific notifications from their own Account tab.</p>
                </div>

                {/* Organization Feature Toggles - Only visible to account owners */}
                {myCoachLevel !== 'coach' && (
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-2">Workout Types</h3>
                  <p className="text-gray-300 text-xs mb-4">Toggle which workout types are available across your organization. Disabled types will be hidden from all coaches. Existing workout data is never deleted — if you re-enable a type, historical data will reappear.</p>
                  <div className="space-y-3">
                    {/* Run */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-accent"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Run</p>
                          <p className="text-gray-500 text-xs">Running workouts with structured builder</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('run')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.run ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.run ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Walk */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-blue-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Walk</p>
                          <p className="text-gray-500 text-xs">Walking workouts with pace targets</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('walk')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.walk ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.walk ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Strength */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-rose-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Strength</p>
                          <p className="text-gray-500 text-xs">Resistance training with exercise library</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('strength')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.strength ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.strength ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* HIIT */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-orange-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">HIIT/CrossFit</p>
                          <p className="text-gray-500 text-xs">High-intensity intervals, circuits, and timed workouts</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('hiit')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.hiit ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.hiit ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Cross Training */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-gold"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Cross Training</p>
                          <p className="text-gray-500 text-xs">General cross-training and supplemental exercises</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('crossTraining')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.crossTraining ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.crossTraining ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Cycling */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-cyan-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Cycling</p>
                          <p className="text-gray-500 text-xs">Bike rides and cycling sessions</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('cycling')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.cycling ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.cycling ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Swimming */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-indigo-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Swimming</p>
                          <p className="text-gray-500 text-xs">Pool and open water swim sessions</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('swimming')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.swimming ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.swimming ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                    {/* Stretching / Mobility */}
                    <div className="flex items-center justify-between bg-primary/30 border border-white/5 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-3 h-3 rounded-full bg-teal-400"></span>
                        <div>
                          <p className="text-white text-sm font-medium">Stretching / Mobility</p>
                          <p className="text-gray-500 text-xs">Flexibility, foam rolling, yoga, and mobility work</p>
                        </div>
                      </div>
                      <button onClick={() => toggleOrgFeature('stretching')} className={`relative w-11 h-6 rounded-full transition-colors ${orgFeatures.stretching ? 'bg-accent' : 'bg-gray-600'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${orgFeatures.stretching ? 'translate-x-5' : 'translate-x-0'}`}></span>
                      </button>
                    </div>
                  </div>
                  {orgFeaturesSaving && <p className="text-accent text-xs mt-3 animate-pulse">Saving...</p>}
                </div>
                )}

                {/* Biometric Login Setup */}
                <BiometricSetup />
              </>
            ) : showExerciseLibrary ? (
              <ExerciseLibraryTab onBack={() => setShowExerciseLibrary(false)} weightUnit={adminWeightUnit} />
            ) : showGuide ? (
              <CoachGuide onBack={() => setShowGuide(false)} />
            ) : showChangelog ? (
              <Changelog viewerRole="coach" />
            ) : showTemplatesView ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-2xl uppercase text-white">Training Templates</h2>
                </div>

                <p className="text-gray-400 text-sm">Save and reuse workout plans. Load templates when creating a week for any client.</p>

                {/* Week Templates */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <div className="flex items-center justify-between">
                    <button onClick={() => toggleTemplateCategory('week')} className="flex items-center gap-2 text-left">
                      <svg className={`w-4 h-4 text-gray-400 transition-transform ${expandedTemplateCategories.has('week') ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                      <h3 className="font-heading text-sm uppercase text-gold">Week Templates ({weekTemplates.length})</h3>
                    </button>
                    {expandedTemplateCategories.has('week') && <button onClick={() => { setCreatingWeekTemplate(!creatingWeekTemplate); setCreatingDayTemplate(false); }} className="bg-gold/10 border border-gold/30 text-gold hover:bg-gold/20 text-xs px-3 py-1.5 rounded-lg transition-colors">{creatingWeekTemplate ? "Cancel" : "+ Create Week Template"}</button>}
                  </div>
                  {expandedTemplateCategories.has('week') && (
                  <div className="mt-4">
                  {/* Create Week Template Form */}
                  {creatingWeekTemplate && (
                    <div className="bg-primary/30 border border-gold/20 rounded-xl p-4 mb-4 space-y-4">
                      <div className="grid md:grid-cols-3 gap-3">
                        <div><label className="text-gray-400 text-xs block mb-1">Template Name *</label><input type="text" value={newWeekTemplateName} onChange={(e) => setNewWeekTemplateName(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. 5K Base Week 3" /></div>
                        <div><label className="text-gray-400 text-xs block mb-1">Category</label><input type="text" value={newWeekTemplateCategory} onChange={(e) => setNewWeekTemplateCategory(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Base Building" /></div>
                        <div><label className="text-gray-400 text-xs block mb-1">Week Focus</label><input type="text" value={newWeekTemplateFocus} onChange={(e) => setNewWeekTemplateFocus(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Speed & Long Run" /></div>
                      </div>
                      <div><label className="text-gold text-xs font-heading uppercase block mb-1">Coach Message</label><textarea value={newWeekTemplateCoachMessage} onChange={(e) => setNewWeekTemplateCoachMessage(e.target.value)} className="w-full bg-primary/50 border border-gold/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold resize-none" rows={2} placeholder="Message shown to client when this template is used..." /></div>
                      {/* Day-by-day with full workout builders */}
                      <div className="space-y-3">
                        {newWeekTemplateDays.map((day, i) => (
                          <div key={day.day} className={`bg-primary/50 border border-white/5 rounded-xl p-3 ${day.workouts[0]?.type === "rest" && day.workouts.length === 1 ? "opacity-70" : ""}`}>
                            <div className="flex items-center gap-2 mb-2">
                              <span className="text-white font-heading text-xs uppercase w-20">{day.day}</span>
                            </div>
                            {day.workouts.map((wo, wi) => (
                              <div key={wi} className="mb-3 last:mb-0">
                                <div className="flex items-center gap-2 flex-wrap mb-2">
                                  <select value={wo.type || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], type: e.target.value, structure: undefined, crossTrainingStructure: undefined }; if (e.target.value === 'rest') { nw[wi] = { ...nw[wi], trainingType: 'Rest', title: '', miles: '', description: '', paceTarget: '' }; } else { nw[wi] = { ...nw[wi], trainingType: '', title: '', miles: '', description: '', paceTarget: '' }; } nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                    <option value="" disabled>Type</option>{workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                                  </select>
                                  {wo.type === "run" && (
                                    <>
                                      <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                        <option value="" disabled>Run Type</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed - Road</option><option value="SpeedTrack">Speed - Track</option><option value="Trail">Trail</option>
                                      </select>
                                      <input type="text" value={wo.miles || ''} readOnly title="Auto-calculated from workout structure below" className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-gray-400 text-xs text-center cursor-not-allowed" placeholder={adminDistanceUnit} />
                                      <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                    </>
                                  )}
                                  {wo.type === "walk" && (
                                    <>
                                      <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                        <option value="" disabled>Walk Type</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                                      </select>
                                      <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], miles: v }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); } }} className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder={adminDistanceUnit} />
                                      <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                    </>
                                  )}
                                  {wo.type === "stretching" && (
                                    <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Type</option><option value="DynamicWarmUp">Dynamic Warm-Up</option><option value="FoamRoll">Foam Roll</option><option value="JointMobility">Joint Mobility</option><option value="Recovery">Recovery</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                                    </select>
                                  )}
                                  {wo.type === "strength" && (
                                    <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Type</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                                    </select>
                                  )}
                                  {wo.type === "hiit" && (
                                    <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Type</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                                    </select>
                                  )}
                                  {wo.type === "swimming" && (
                                    <>
                                      <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                        <option value="" disabled>Type</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                      </select>
                                      <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], miles: v }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); } }} className="w-16 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Meters" />
                                      <span className="text-gray-400 text-xs">m</span>
                                    </>
                                  )}
                                  {wo.type === "rest" && <span className="text-green-400 text-xs">Rest Day</span>}
                                  {day.workouts.length > 1 && <button type="button" onClick={() => { const nd = [...newWeekTemplateDays]; nd[i] = { ...nd[i], workouts: nd[i].workouts.filter((_, idx) => idx !== wi) }; setNewWeekTemplateDays(nd); }} className="text-red-400 hover:text-red-300 text-xs ml-auto">Remove</button>}
                                </div>
                                {/* Full workout builders */}
                                {wo.type === "run" && (
                                  <>
                                    <StructuredRunBuilder
                                      structure={(wo as any).structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                      distanceUnit={wo.distanceUnit || adminDistanceUnit}
                                      onChange={(structure) => {
                                        const nd = [...newWeekTemplateDays];
                                        const nw = [...nd[i].workouts];
                                        (nw[wi] as any).structure = structure;
                                        const woUnit = (nw[wi] as any).distanceUnit || adminDistanceUnit;
                                        const autoValue = calculateTotalDistance(structure, woUnit);
                                        if (autoValue > 0) { (nw[wi] as any).miles = autoValue.toString(); }
                                        nd[i] = { ...nd[i], workouts: nw };
                                        setNewWeekTemplateDays(nd);
                                      }}
                                    />
                                    <div className="mt-2">
                                      <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (free text)" />
                                    </div>
                                  </>
                                )}
                                {wo.type === "walk" && (
                                  <div className="mt-2">
                                    <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" />
                                  </div>
                                )}
                                {wo.type === "cross" && (
                                  <>
                                    <div className="mt-2"><input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div>
                                    <StructuredCrossTrainingBuilder
                                      structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                      weightUnit={adminWeightUnit}
                                      exerciseLibrary={exerciseLibrary}
                                      onChange={(crossTrainingStructure) => {
                                        const nd = [...newWeekTemplateDays];
                                        const nw = [...nd[i].workouts];
                                        (nw[wi] as any).crossTrainingStructure = crossTrainingStructure;
                                        const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                        (nw[wi] as any).description = desc;
                                        nd[i] = { ...nd[i], workouts: nw };
                                        setNewWeekTemplateDays(nd);
                                      }}
                                    />
                                    <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>
                                  </>
                                )}
                                {(wo.type === "strength" || wo.type === "hiit" || wo.type === "stretching") && (
                                  <>
                                    <div className="mt-2"><input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div>
                                    <StructuredCrossTrainingBuilder
                                      structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                      weightUnit={adminWeightUnit}
                                      exerciseLibrary={exerciseLibrary}
                                      workoutType={wo.type}
                                      showRounds={wo.type === "hiit"}
                                      hiitSubtype={wo.type === "hiit" ? wo.trainingType : undefined}
                                      onChange={(crossTrainingStructure) => {
                                        const nd = [...newWeekTemplateDays];
                                        const nw = [...nd[i].workouts];
                                        (nw[wi] as any).crossTrainingStructure = crossTrainingStructure;
                                        const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                        (nw[wi] as any).description = desc;
                                        nd[i] = { ...nd[i], workouts: nw };
                                        setNewWeekTemplateDays(nd);
                                      }}
                                    />
                                    <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>
                                  </>
                                )}
                                {wo.type === "cycling" && (
                                  <textarea value={wo.description || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], description: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full mt-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} placeholder="Full workout details..." />
                                )}
                                {wo.type === "swimming" && (
                                  <div className="grid md:grid-cols-2 gap-2 mt-2">
                                    <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title (e.g. 10x100m sprints)" />
                                    <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                                    <textarea value={wo.description || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], description: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="md:col-span-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" />
                                  </div>
                                )}
                                {wo.type === "rest" && <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...newWeekTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setNewWeekTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>}
                              </div>
                            ))}
                            <button type="button" onClick={() => { const nd = [...newWeekTemplateDays]; nd[i] = { ...nd[i], workouts: [...nd[i].workouts, { type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }; setNewWeekTemplateDays(nd); }} className="text-accent text-xs hover:underline mt-1">+ Add another workout</button>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-3">
                        <button onClick={handleCreateWeekTemplate} disabled={!newWeekTemplateName.trim() || savingTemplate} className="bg-gold hover:bg-yellow-600 text-primary font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingTemplate ? "Saving..." : "Save Template"}</button>
                        <button onClick={() => setCreatingWeekTemplate(false)} className="text-gray-400 text-sm">Cancel</button>
                      </div>
                    </div>
                  )}
                  {weekTemplates.length === 0 ? (
                    <p className="text-gray-300 text-sm">No week templates saved yet. Build a week plan for a client and click &ldquo;Save as Template&rdquo; to create one.</p>
                  ) : (
                    <div className="space-y-3">
                      {weekTemplates.map((t) => {
                        // Normalize days: support both old flat format and new workouts-array format
                        const normDays = (t.data.days || []).map((d: any) => {
                          if (d.workouts && d.workouts.length > 0) {
                            const wo = d.workouts[0];
                            return { day: d.day, type: wo.type || 'rest', trainingType: wo.trainingType || '', title: wo.title || '', miles: wo.miles || '', distanceUnit: wo.distanceUnit || 'mi', workouts: d.workouts };
                          }
                          return { day: d.day, type: d.type || 'rest', trainingType: d.trainingType || '', title: d.title || '', miles: d.miles || '', distanceUnit: d.distanceUnit || 'mi' };
                        });
                        const runCount = normDays.filter((d: any) => d.type === 'run').length;
                        const crossCount = normDays.filter((d: any) => d.type === 'cross').length;
                        const restCount = normDays.filter((d: any) => d.type === 'rest').length;
                        const walkCount = normDays.filter((d: any) => d.type === 'walk').length;
                        const isEditing = editingTemplateId === t.id;
                        return (
                        <div key={t.id} className="bg-primary/30 border border-white/5 rounded-xl p-4">
                          {!isEditing ? (
                            <>
                          <div className="flex items-center justify-between">
                            <button onClick={() => toggleTemplateItem(t.id)} className="flex items-center gap-2 text-left flex-1">
                              <svg className={`w-3 h-3 text-gray-500 transition-transform ${expandedTemplateItems.has(t.id) ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                              <div>
                                <h4 className="text-white font-medium">{t.name}</h4>
                                <p className="text-gray-300 text-xs">{t.category && <span className="text-gold">{t.category} · </span>}{runCount} run{runCount !== 1 ? 's' : ''}{crossCount > 0 ? `, ${crossCount} cross` : ''}{walkCount > 0 ? `, ${walkCount} walk` : ''}, {restCount} rest{t.data.focus && ` · Focus: ${t.data.focus}`}</p>
                              </div>
                            </button>
                            <div className="flex items-center gap-2">
                              <button onClick={() => startEditingTemplate(t)} className="text-gray-500 hover:text-white text-xs transition-colors border border-white/10 px-3 py-1 rounded">Edit</button>
                              <button onClick={() => handleDeleteTemplate(t.id)} className="text-gray-500 hover:text-red-400 text-xs transition-colors border border-white/10 px-3 py-1 rounded">Delete</button>
                            </div>
                          </div>
                          {expandedTemplateItems.has(t.id) && (
                          <div className="mt-3 space-y-2">
                          {/* Detailed day-by-day breakdown */}
                          {normDays.map((d: any, i: number) => {
                            const workouts = d.workouts || [{ type: d.type, trainingType: d.trainingType, title: d.title, miles: d.miles, description: d.description || '', paceTarget: d.paceTarget || '', coachNotes: d.coachNotes || '', location: d.location || '' }];
                            return (
                              <div key={i} className={`border-l-2 rounded-r-lg p-3 ${d.type === 'run' ? 'border-l-accent bg-accent/5' : d.type === 'cross' ? 'border-l-gold bg-gold/5' : d.type === 'walk' ? 'border-l-blue-500 bg-blue-500/5' : d.type === 'cycling' ? 'border-l-cyan-500 bg-cyan-500/5' : d.type === 'stretching' ? 'border-l-teal-500 bg-teal-500/5' : d.type === 'strength' ? 'border-l-rose-500 bg-rose-500/5' : d.type === 'hiit' ? 'border-l-orange-500 bg-orange-500/5' : d.type === 'swimming' ? 'border-l-indigo-500 bg-indigo-500/5' : 'border-l-green-500 bg-green-500/5'}`}>
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-white font-heading text-xs uppercase">{d.day}</span>
                                  <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${getTypeBadge(d.type || 'rest')}`}>{getTypeLabel(d.type)}</span>
                                  {d.trainingType && d.trainingType !== 'Rest' && <span className="text-gray-400 text-xs">{getTrainingTypeLabel(d.trainingType)}</span>}
                                  {formatProgrammedDistance(d) && <span className="text-accent text-xs font-medium">{formatProgrammedDistance(d)}</span>}
                                </div>
                                {workouts.map((wo: any, wi: number) => (
                                  <div key={wi} className={`${wi > 0 ? 'mt-2 pt-2 border-t border-white/5' : ''}`}>
                                    {wo.title && <p className="text-white text-sm font-medium">{wo.title}</p>}
                                    {wo.description && <p className="text-gray-300 text-xs mt-0.5">{wo.description}</p>}
                                    {wo.structure && (
                                      <p className="text-gray-300 text-xs mt-1 whitespace-pre-line">{wo.structure.exercises ? formatCrossTrainingForDisplay(wo.structure) : formatStructureForDisplay(wo.structure)}</p>
                                    )}
                                    {wo.paceTarget && <p className="text-accent text-xs mt-0.5">Target: {wo.paceTarget}</p>}
                                    {wo.location && <p className="text-gray-500 text-xs mt-0.5">📍 {wo.location}</p>}
                                    {wo.coachNotes && <p className="text-gold text-xs mt-0.5 italic">Notes: {wo.coachNotes}</p>}
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                          {t.data.coachMessage && (
                            <div className="mt-2 bg-gold/5 border border-gold/10 rounded-lg p-2">
                              <p className="text-gold text-xs">Coach message: {t.data.coachMessage}</p>
                            </div>
                          )}
                          </div>
                          )}
                            </>
                          ) : (
                            /* INLINE EDIT MODE for week template */
                            <div className="space-y-4">
                              <div className="flex items-center justify-between">
                                <h4 className="text-white font-heading text-sm uppercase">Editing: {t.name}</h4>
                                <div className="flex items-center gap-2">
                                  <button onClick={handleSaveEditedTemplate} disabled={savingTemplateEdit} className="bg-green-600 hover:bg-green-700 text-white font-bold py-1.5 px-4 rounded-lg text-xs disabled:opacity-50">{savingTemplateEdit ? "Saving..." : "Save"}</button>
                                  <button onClick={() => setEditingTemplateId(null)} className="text-gray-400 hover:text-white text-xs border border-white/10 px-3 py-1.5 rounded-lg">Cancel</button>
                                </div>
                              </div>
                              <div className="grid md:grid-cols-3 gap-3">
                                <div><label className="text-gray-400 text-xs block mb-1">Template Name</label><input type="text" value={editTemplateName} onChange={(e) => setEditTemplateName(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" /></div>
                                <div><label className="text-gray-400 text-xs block mb-1">Category</label><input type="text" value={editTemplateCategory} onChange={(e) => setEditTemplateCategory(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Base Building" /></div>
                                <div><label className="text-gray-400 text-xs block mb-1">Week Focus</label><input type="text" value={editTemplateFocus} onChange={(e) => setEditTemplateFocus(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Speed & Long Run" /></div>
                              </div>
                              <div><label className="text-gold text-xs font-heading uppercase block mb-1">Coach Message</label><textarea value={editTemplateCoachMessage} onChange={(e) => setEditTemplateCoachMessage(e.target.value)} className="w-full bg-primary/50 border border-gold/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold resize-none" rows={2} placeholder="Message shown to client..." /></div>
                              {/* Day-by-day editing with full builders */}
                              <div className="space-y-3">
                                {editTemplateDays.map((day, i) => (
                                  <div key={day.day} className={`bg-primary/50 border border-white/5 rounded-xl p-3 ${day.workouts[0]?.type === "rest" && day.workouts.length === 1 ? "opacity-70" : ""}`}>
                                    <div className="flex items-center gap-2 mb-2">
                                      <span className="text-white font-heading text-xs uppercase w-20">{day.day}</span>
                                    </div>
                                    {day.workouts.map((wo, wi) => (
                                      <div key={wi} className="mb-3 last:mb-0">
                                        <div className="flex items-center gap-2 flex-wrap mb-2">
                                          <select value={wo.type || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], type: e.target.value, structure: undefined, crossTrainingStructure: undefined }; if (e.target.value === 'rest') { nw[wi] = { ...nw[wi], trainingType: 'Rest', title: '', miles: '', description: '', paceTarget: '' }; } else { nw[wi] = { ...nw[wi], trainingType: '', title: '', miles: '', description: '', paceTarget: '' }; } nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                            <option value="" disabled>Type</option>{workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                                          </select>
                                          {wo.type === "run" && (
                                            <>
                                              <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                                <option value="" disabled>Run Type</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed - Road</option><option value="SpeedTrack">Speed - Track</option><option value="Trail">Trail</option>
                                              </select>
                                              <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], miles: v }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); } }} className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder={adminDistanceUnit} />
                                              <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                            </>
                                          )}
                                          {wo.type === "walk" && (
                                            <>
                                              <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                                <option value="" disabled>Walk Type</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                                              </select>
                                              <input type="text" value={wo.miles || ''} readOnly title="Auto-calculated from workout structure below" className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-gray-400 text-xs text-center cursor-not-allowed" placeholder={adminDistanceUnit} />
                                              <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                            </>
                                          )}
                                          {wo.type === "stretching" && (
                                            <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                              <option value="" disabled>Type</option><option value="DynamicWarmUp">Dynamic Warm-Up</option><option value="FoamRoll">Foam Roll</option><option value="JointMobility">Joint Mobility</option><option value="Recovery">Recovery</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                                            </select>
                                          )}
                                          {wo.type === "strength" && (
                                            <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                              <option value="" disabled>Type</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                                            </select>
                                          )}
                                          {wo.type === "hiit" && (
                                            <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                              <option value="" disabled>Type</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                                            </select>
                                          )}
                                          {wo.type === "swimming" && (
                                            <>
                                              <select value={wo.trainingType || ""} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], trainingType: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                                <option value="" disabled>Type</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                              </select>
                                              <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], miles: v }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); } }} className="w-16 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Meters" />
                                              <span className="text-gray-400 text-xs">m</span>
                                            </>
                                          )}
                                          {wo.type === "rest" && <span className="text-green-400 text-xs">Rest Day</span>}
                                          {day.workouts.length > 1 && <button type="button" onClick={() => { const nd = [...editTemplateDays]; nd[i] = { ...nd[i], workouts: nd[i].workouts.filter((_: any, idx: number) => idx !== wi) }; setEditTemplateDays(nd); }} className="text-red-400 hover:text-red-300 text-xs ml-auto">Remove</button>}
                                        </div>
                                        {/* Full workout builders */}
                                        {wo.type === "run" && (
                                          <>
                                            <StructuredRunBuilder
                                              structure={(wo as any).structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                              distanceUnit={wo.distanceUnit || adminDistanceUnit}
                                              onChange={(structure) => {
                                                const nd = [...editTemplateDays];
                                                const nw = [...nd[i].workouts];
                                                (nw[wi] as any).structure = structure;
                                                const woUnit = (nw[wi] as any).distanceUnit || adminDistanceUnit;
                                                const autoValue = calculateTotalDistance(structure, woUnit);
                                                if (autoValue > 0) { (nw[wi] as any).miles = autoValue.toString(); }
                                                nd[i] = { ...nd[i], workouts: nw };
                                                setEditTemplateDays(nd);
                                              }}
                                            />
                                            <div className="mt-2">
                                              <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (free text)" />
                                            </div>
                                          </>
                                        )}
                                        {wo.type === "walk" && (
                                          <div className="mt-2">
                                            <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes" />
                                          </div>
                                        )}
                                        {wo.type === "cross" && (
                                          <>
                                            <div className="mt-2"><input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div>
                                            <StructuredCrossTrainingBuilder
                                              structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                              weightUnit={adminWeightUnit}
                                              exerciseLibrary={exerciseLibrary}
                                              onChange={(crossTrainingStructure) => {
                                                const nd = [...editTemplateDays];
                                                const nw = [...nd[i].workouts];
                                                (nw[wi] as any).crossTrainingStructure = crossTrainingStructure;
                                                const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                                (nw[wi] as any).description = desc;
                                                nd[i] = { ...nd[i], workouts: nw };
                                                setEditTemplateDays(nd);
                                              }}
                                            />
                                            <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>
                                          </>
                                        )}
                                        {(wo.type === "strength" || wo.type === "hiit" || wo.type === "stretching") && (
                                          <>
                                            <div className="mt-2"><input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Title" /></div>
                                            <StructuredCrossTrainingBuilder
                                              structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                              weightUnit={adminWeightUnit}
                                              exerciseLibrary={exerciseLibrary}
                                              workoutType={wo.type}
                                              showRounds={wo.type === "hiit"}
                                              hiitSubtype={wo.type === "hiit" ? wo.trainingType : undefined}
                                              onChange={(crossTrainingStructure) => {
                                                const nd = [...editTemplateDays];
                                                const nw = [...nd[i].workouts];
                                                (nw[wi] as any).crossTrainingStructure = crossTrainingStructure;
                                                const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                                (nw[wi] as any).description = desc;
                                                nd[i] = { ...nd[i], workouts: nw };
                                                setEditTemplateDays(nd);
                                              }}
                                            />
                                            <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>
                                          </>
                                        )}
                                        {wo.type === "cycling" && (
                                          <textarea value={wo.description || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], description: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full mt-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent resize-none" rows={2} placeholder="Full workout details..." />
                                        )}
                                        {wo.type === "swimming" && (
                                          <div className="grid md:grid-cols-2 gap-2 mt-2">
                                            <input type="text" value={wo.title || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], title: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title (e.g. 10x100m sprints)" />
                                            <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                                            <textarea value={wo.description || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], description: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="md:col-span-2 bg-primary/50 border border-white/10 rounded px-2 py-2 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" />
                                          </div>
                                        )}
                                        {wo.type === "rest" && <div className="mt-2"><input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nd = [...editTemplateDays]; const nw = [...nd[i].workouts]; nw[wi] = { ...nw[wi], coachNotes: e.target.value }; nd[i] = { ...nd[i], workouts: nw }; setEditTemplateDays(nd); }} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Coach notes (optional)" /></div>}
                                      </div>
                                    ))}
                                    <button type="button" onClick={() => { const nd = [...editTemplateDays]; nd[i] = { ...nd[i], workouts: [...nd[i].workouts, { type: "", trainingType: "", title: "", miles: "", description: "", paceTarget: "", location: "", coachNotes: "", distanceUnit: adminDistanceUnit }] }; setEditTemplateDays(nd); }} className="text-accent text-xs hover:underline mt-1">+ Add another workout</button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );})}
                    </div>
                  )}
                  </div>
                  )}
                </div>

                {/* Day Templates */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <div className="flex items-center justify-between">
                    <button onClick={() => toggleTemplateCategory('day')} className="flex items-center gap-2 text-left">
                      <svg className={`w-4 h-4 text-gray-400 transition-transform ${expandedTemplateCategories.has('day') ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                      <h3 className="font-heading text-sm uppercase text-gold">Day Templates ({dayTemplates.length})</h3>
                    </button>
                    {expandedTemplateCategories.has('day') && <button onClick={() => { setCreatingDayTemplate(!creatingDayTemplate); setCreatingWeekTemplate(false); }} className="bg-gold/10 border border-gold/30 text-gold hover:bg-gold/20 text-xs px-3 py-1.5 rounded-lg transition-colors">{creatingDayTemplate ? "Cancel" : "+ Create Day Template"}</button>}
                  </div>
                  {expandedTemplateCategories.has('day') && (
                  <div className="mt-4">
                  {/* Create Day Template Form */}
                  {creatingDayTemplate && (
                    <div className="bg-primary/30 border border-gold/20 rounded-xl p-4 mb-4 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div><label className="text-gray-400 text-xs block mb-1">Template Name *</label><input type="text" value={newDayTemplateName} onChange={(e) => setNewDayTemplateName(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Easy 4 Miler" /></div>
                        <div><label className="text-gray-400 text-xs block mb-1">Category</label><input type="text" value={newDayTemplateCategory} onChange={(e) => setNewDayTemplateCategory(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="e.g. Easy Days" /></div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <select value={newDayTemplateData.type || ""} onChange={(e) => { const newType = e.target.value; setNewDayTemplateData((prev: any) => ({ ...prev, type: newType, trainingType: newType === 'rest' ? 'Rest' : '', title: '', miles: '', description: '', paceTarget: '', structure: undefined, crossTrainingStructure: undefined })); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                          <option value="" disabled>Type</option>{workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                        </select>
                        {newDayTemplateData.type === "run" && (
                          <>
                            <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                              <option value="" disabled>Run Type</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed - Road</option><option value="SpeedTrack">Speed - Track</option><option value="Trail">Trail</option>
                            </select>
                            <input type="text" value={newDayTemplateData.miles || ''} readOnly title="Auto-calculated from workout structure below" className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-gray-400 text-xs text-center cursor-not-allowed" placeholder={adminDistanceUnit} />
                            <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                          </>
                        )}
                        {newDayTemplateData.type === "walk" && (
                          <>
                            <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                              <option value="" disabled>Walk Type</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                            </select>
                            <input type="text" value={newDayTemplateData.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setNewDayTemplateData((prev: any) => ({ ...prev, miles: v })); }} className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder={adminDistanceUnit} />
                            <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                          </>
                        )}
                        {newDayTemplateData.type === "stretching" && (
                          <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                            <option value="" disabled>Type</option><option value="DynamicWarmUp">Dynamic Warm-Up</option><option value="FoamRoll">Foam Roll</option><option value="JointMobility">Joint Mobility</option><option value="Recovery">Recovery</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                          </select>
                        )}
                        {newDayTemplateData.type === "strength" && (
                          <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                            <option value="" disabled>Type</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                          </select>
                        )}
                        {newDayTemplateData.type === "hiit" && (
                          <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                            <option value="" disabled>Type</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                          </select>
                        )}
                        {newDayTemplateData.type === "swimming" && (
                          <>
                            <select value={newDayTemplateData.trainingType || ""} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                              <option value="" disabled>Type</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                            </select>
                            <input type="text" value={newDayTemplateData.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setNewDayTemplateData((prev: any) => ({ ...prev, miles: v })); }} className="w-16 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Meters" />
                            <span className="text-gray-400 text-xs">m</span>
                          </>
                        )}
                      </div>
                      {/* Full workout builders for day template */}
                      {newDayTemplateData.type === "run" && (
                        <>
                          <StructuredRunBuilder
                            structure={newDayTemplateData.structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (newDayTemplateData.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (newDayTemplateData.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                            distanceUnit={newDayTemplateData.distanceUnit || adminDistanceUnit}
                            onChange={(structure) => {
                              const woUnit = newDayTemplateData.distanceUnit || adminDistanceUnit;
                              const autoValue = calculateTotalDistance(structure, woUnit);
                              setNewDayTemplateData((prev: any) => ({ ...prev, structure, ...(autoValue > 0 ? { miles: autoValue.toString() } : {}) }));
                            }}
                          />
                          <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (free text)" />
                        </>
                      )}
                      {newDayTemplateData.type === "walk" && (
                        <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                      )}
                      {newDayTemplateData.type === "cross" && (
                        <>
                          <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                          <StructuredCrossTrainingBuilder
                            structure={newDayTemplateData.crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                            weightUnit={adminWeightUnit}
                            exerciseLibrary={exerciseLibrary}
                            onChange={(crossTrainingStructure) => {
                              const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                              setNewDayTemplateData((prev: any) => ({ ...prev, crossTrainingStructure, description: desc }));
                            }}
                          />
                          <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                        </>
                      )}
                      {(newDayTemplateData.type === "strength" || newDayTemplateData.type === "hiit" || newDayTemplateData.type === "stretching") && (
                        <>
                          <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                          <StructuredCrossTrainingBuilder
                            structure={newDayTemplateData.crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                            weightUnit={adminWeightUnit}
                            exerciseLibrary={exerciseLibrary}
                            workoutType={newDayTemplateData.type}
                            showRounds={newDayTemplateData.type === "hiit"}
                            hiitSubtype={newDayTemplateData.type === "hiit" ? newDayTemplateData.trainingType : undefined}
                            onChange={(crossTrainingStructure) => {
                              const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                              setNewDayTemplateData((prev: any) => ({ ...prev, crossTrainingStructure, description: desc }));
                            }}
                          />
                          <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                        </>
                      )}
                      {newDayTemplateData.type === "cycling" && (
                        <div className="space-y-2">
                          <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                          <textarea value={newDayTemplateData.description || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, description: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Full workout details..." />
                        </div>
                      )}
                      {newDayTemplateData.type === "swimming" && (
                        <div className="space-y-2">
                          <input type="text" value={newDayTemplateData.title || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title (e.g. 10x100m sprints)" />
                          <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                          <textarea value={newDayTemplateData.description || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, description: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" />
                        </div>
                      )}
                      {newDayTemplateData.type === "rest" && (
                        <input type="text" value={newDayTemplateData.coachNotes || ''} onChange={(e) => setNewDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                      )}
                      <div className="flex gap-3">
                        <button onClick={handleCreateDayTemplate} disabled={!newDayTemplateName.trim() || savingTemplate} className="bg-gold hover:bg-yellow-600 text-primary font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingTemplate ? "Saving..." : "Save Template"}</button>
                        <button onClick={() => setCreatingDayTemplate(false)} className="text-gray-400 text-sm">Cancel</button>
                      </div>
                    </div>
                  )}
                  {dayTemplates.length === 0 ? (
                    <p className="text-gray-300 text-sm">No day templates saved yet. When creating a week, click &ldquo;Save Day as Template&rdquo; on any workout to save it.</p>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-3">
                      {dayTemplates.map((t) => {
                        const isDayEditing = editingDayTemplateId === t.id;
                        return (
                        <div key={t.id} className={`border rounded-xl p-4 ${t.data.type === 'run' ? 'border-accent/20 bg-accent/5' : t.data.type === 'cross' ? 'border-gold/20 bg-gold/5' : t.data.type === 'walk' ? 'border-blue-500/20 bg-blue-500/5' : t.data.type === 'stretching' ? 'border-purple-500/20 bg-purple-500/5' : 'border-green-500/20 bg-green-500/5'}`}>
                          {!isDayEditing ? (
                            <>
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="text-white text-sm font-medium">{t.name}</h4>
                            <div className="flex items-center gap-2">
                              <button onClick={() => startEditingDayTemplate(t)} className="text-gray-500 hover:text-white text-xs transition-colors">Edit</button>
                              <button onClick={() => handleDeleteTemplate(t.id)} className="text-gray-500 hover:text-red-400 text-xs transition-colors">Delete</button>
                            </div>
                          </div>
                          <div className="space-y-1 text-xs">
                            {t.category && <p className="text-gold">{t.category}</p>}
                            <p className="text-gray-400">
                              <span className={`font-bold px-1.5 py-0.5 rounded ${getTypeBadge(t.data.type || 'rest')}`}>{getTypeLabel(t.data.type)}</span>
                              {t.data.trainingType && t.data.trainingType !== 'Rest' && <span> · {getTrainingTypeLabel(t.data.trainingType)}</span>}
                              {formatProgrammedDistance(t.data) && <span> · {formatProgrammedDistance(t.data)}</span>}
                            </p>
                            {t.data.title && <p className="text-white">{t.data.title}</p>}
                            {t.data.description && <p className="text-gray-400">{t.data.description}</p>}
                            {t.data.paceTarget && <p className="text-accent">Target: {t.data.paceTarget}</p>}
                            {t.data.location && <p className="text-gray-500">Location: {t.data.location}</p>}
                            {t.data.coachNotes && <p className="text-gold">Notes: {t.data.coachNotes}</p>}
                          </div>
                            </>
                          ) : (
                            /* INLINE EDIT MODE for day template */
                            <div className="space-y-3">
                              <div className="flex items-center justify-between">
                                <span className="text-white text-xs font-heading uppercase">Edit Day Template</span>
                                <div className="flex items-center gap-2">
                                  <button onClick={handleSaveEditedDayTemplate} disabled={savingTemplateEdit} className="bg-green-600 hover:bg-green-700 text-white font-bold py-1 px-3 rounded text-xs disabled:opacity-50">{savingTemplateEdit ? "..." : "Save"}</button>
                                  <button onClick={() => setEditingDayTemplateId(null)} className="text-gray-400 hover:text-white text-xs">Cancel</button>
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <input type="text" value={editDayTemplateName} onChange={(e) => setEditDayTemplateName(e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Name" />
                                <input type="text" value={editDayTemplateCategory} onChange={(e) => setEditDayTemplateCategory(e.target.value)} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Category" />
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <select value={editDayTemplateData.type || ""} onChange={(e) => { const newType = e.target.value; setEditDayTemplateData((prev: any) => ({ ...prev, type: newType, trainingType: newType === 'rest' ? 'Rest' : '', title: '', miles: '', description: '', paceTarget: '', structure: undefined, crossTrainingStructure: undefined })); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                  <option value="" disabled>Type</option>{workoutTypeOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                                </select>
                                {editDayTemplateData.type === "run" && (
                                  <>
                                    <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Run Type</option><option value="ClosePace">Close to Race Pace</option><option value="Easy">Easy Run</option><option value="Intervals">Intervals</option><option value="LongRun">Long Run</option><option value="Progressive">Progressive</option><option value="RacePace">Race Pace</option><option value="SpeedRoad">Speed - Road</option><option value="SpeedTrack">Speed - Track</option><option value="Trail">Trail</option>
                                    </select>
                                    <input type="text" value={editDayTemplateData.miles || ''} readOnly title="Auto-calculated from workout structure below" className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-gray-400 text-xs text-center cursor-not-allowed" placeholder={adminDistanceUnit} />
                                    <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                  </>
                                )}
                                {editDayTemplateData.type === "walk" && (
                                  <>
                                    <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Walk Type</option><option value="WalkPower">Walk Power</option><option value="WalkRecovery">Walk Recovery</option>
                                    </select>
                                    <input type="text" value={editDayTemplateData.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setEditDayTemplateData((prev: any) => ({ ...prev, miles: v })); }} className="w-14 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder={adminDistanceUnit} />
                                    <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 min-w-24 focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                  </>
                                )}
                                {editDayTemplateData.type === "stretching" && (
                                  <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                    <option value="" disabled>Type</option><option value="DynamicWarmUp">Dynamic Warm-Up</option><option value="FoamRoll">Foam Roll</option><option value="JointMobility">Joint Mobility</option><option value="Recovery">Recovery</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                                  </select>
                                )}
                                {editDayTemplateData.type === "strength" && (
                                  <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                    <option value="" disabled>Type</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                                  </select>
                                )}
                                {editDayTemplateData.type === "hiit" && (
                                  <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                    <option value="" disabled>Type</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                                  </select>
                                )}
                                {editDayTemplateData.type === "swimming" && (
                                  <>
                                    <select value={editDayTemplateData.trainingType || ""} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, trainingType: e.target.value }))} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent">
                                      <option value="" disabled>Type</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                    </select>
                                    <input type="text" value={editDayTemplateData.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) setEditDayTemplateData((prev: any) => ({ ...prev, miles: v })); }} className="w-16 bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs text-center focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Meters" />
                                    <span className="text-gray-400 text-xs">m</span>
                                  </>
                                )}
                              </div>
                              {/* Full workout builders for day template edit */}
                              {editDayTemplateData.type === "run" && (
                                <>
                                  <StructuredRunBuilder
                                    structure={editDayTemplateData.structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (editDayTemplateData.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (editDayTemplateData.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                    distanceUnit={editDayTemplateData.distanceUnit || adminDistanceUnit}
                                    onChange={(structure) => {
                                      const woUnit = editDayTemplateData.distanceUnit || adminDistanceUnit;
                                      const autoValue = calculateTotalDistance(structure, woUnit);
                                      setEditDayTemplateData((prev: any) => ({ ...prev, structure, ...(autoValue > 0 ? { miles: autoValue.toString() } : {}) }));
                                    }}
                                  />
                                  <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (free text)" />
                                </>
                              )}
                              {editDayTemplateData.type === "walk" && (
                                <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                              )}
                              {editDayTemplateData.type === "cross" && (
                                <>
                                  <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                  <StructuredCrossTrainingBuilder
                                    structure={editDayTemplateData.crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                    weightUnit={adminWeightUnit}
                                    onChange={(crossTrainingStructure) => {
                                      const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                      setEditDayTemplateData((prev: any) => ({ ...prev, crossTrainingStructure, description: desc }));
                                    }}
                                  />
                                  <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                                </>
                              )}
                              {(editDayTemplateData.type === "strength" || editDayTemplateData.type === "hiit" || editDayTemplateData.type === "stretching") && (
                                <>
                                  <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                  <StructuredCrossTrainingBuilder
                                    structure={editDayTemplateData.crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                    weightUnit={adminWeightUnit}
                                    exerciseLibrary={exerciseLibrary}
                                    workoutType={editDayTemplateData.type}
                                    showRounds={editDayTemplateData.type === "hiit"}
                                    hiitSubtype={editDayTemplateData.type === "hiit" ? editDayTemplateData.trainingType : undefined}
                                    onChange={(crossTrainingStructure) => {
                                      const desc = formatCrossTrainingForDisplay(crossTrainingStructure);
                                      setEditDayTemplateData((prev: any) => ({ ...prev, crossTrainingStructure, description: desc }));
                                    }}
                                  />
                                  <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                                </>
                              )}
                              {editDayTemplateData.type === "cycling" && (
                                <div className="space-y-2">
                                  <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title" />
                                  <textarea value={editDayTemplateData.description || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, description: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Full workout details..." />
                                </div>
                              )}
                              {editDayTemplateData.type === "swimming" && (
                                <div className="space-y-2">
                                  <input type="text" value={editDayTemplateData.title || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, title: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Title (e.g. 10x100m sprints)" />
                                  <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes" />
                                  <textarea value={editDayTemplateData.description || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, description: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent resize-none" rows={2} placeholder="Workout details (e.g. Warm-up 200m easy, Main set 10x100m @ 1:45, Cool-down 200m easy)" />
                                </div>
                              )}
                              {editDayTemplateData.type === "rest" && (
                                <input type="text" value={editDayTemplateData.coachNotes || ''} onChange={(e) => setEditDayTemplateData((prev: any) => ({ ...prev, coachNotes: e.target.value }))} className="w-full bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-2 focus:ring-accent" placeholder="Coach notes (optional)" />
                              )}
                            </div>
                          )}
                        </div>
                      );})}
                    </div>
                  )}
                  </div>
                  )}
                </div>

                {/* Program Templates */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <div className="flex items-center justify-between">
                    <button onClick={() => toggleTemplateCategory('program')} className="flex items-center gap-2 text-left">
                      <svg className={`w-4 h-4 text-gray-400 transition-transform ${expandedTemplateCategories.has('program') ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                      <div>
                        <h3 className="font-heading text-sm uppercase text-purple-400">Program Templates ({programTemplates.length})</h3>
                        <p className="text-gray-500 text-xs mt-0.5">Multi-week structured training programs that auto-populate when creating weeks for assigned clients</p>
                      </div>
                    </button>
                    {expandedTemplateCategories.has('program') && <button onClick={() => {
                      if (creatingProgram) { setCreatingProgram(false); } else {
                        setCreatingProgram(true); setEditingProgramId(null);
                        setProgramName(""); setProgramCategory(""); setProgramTotalWeeks(20);
                        setProgramWeeks(initProgramWeeks(20)); setProgramExpandedWeek(null);
                      }
                    }} className="bg-purple-500/10 border border-purple-500/30 text-purple-400 hover:bg-purple-500/20 text-xs px-3 py-1.5 rounded-lg transition-colors">{creatingProgram ? "Cancel" : "+ Create Program"}</button>}
                  </div>
                  {expandedTemplateCategories.has('program') && (
                  <div className="mt-4">
                  {/* Create / Edit Program Form */}
                  {(creatingProgram || editingProgramId) && (
                    <div className="bg-primary/30 border border-purple-500/20 rounded-xl p-4 mb-4 space-y-4">
                      <div className="grid md:grid-cols-3 gap-3">
                        <div><label className="text-gray-400 text-xs block mb-1">Program Name *</label><input type="text" value={programName} onChange={(e) => setProgramName(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="e.g. Marathon 20-Week" /></div>
                        <div><label className="text-gray-400 text-xs block mb-1">Category</label><input type="text" value={programCategory} onChange={(e) => setProgramCategory(e.target.value)} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="e.g. Marathon, Half Marathon" /></div>
                        <div><label className="text-gray-400 text-xs block mb-1">Total Weeks *</label>
                          <input type="text" inputMode="numeric" value={programTotalWeeks || ''} onChange={(e) => {
                            const val = e.target.value;
                            if (val === '') { setProgramTotalWeeks(0); return; }
                            const n = parseInt(val);
                            if (isNaN(n) || n < 0 || n > 52) return;
                            setProgramTotalWeeks(n);
                            // Resize weeks array
                            if (n > 0) {
                              setProgramWeeks((prev) => {
                                if (prev.length === n) return prev;
                                if (prev.length < n) {
                                  const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
                                  return [...prev, ...Array.from({ length: n - prev.length }, (_, i) => ({
                                    weekNumber: prev.length + i + 1, label: "",
                                    days: dayNames.map(day => ({ day, workouts: [{ type: "", trainingType: "", miles: "", title: "", description: "", distanceUnit: adminDistanceUnit }] })),
                                  }))];
                                }
                                return prev.slice(0, n);
                              });
                            }
                          }} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="e.g. 20" />
                        </div>
                      </div>

                      {/* Week-by-week summary grid */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-purple-300 text-xs font-heading uppercase">Week-by-Week Plan ({programWeeks.length} weeks)</span>
                          <span className="text-gray-500 text-xs">Week 1 = start of training · Week {programTotalWeeks} = race week · Distances in {adminDistanceUnit}</span>
                        </div>
                        <div className="grid grid-cols-1 gap-1 max-h-[600px] overflow-y-auto">
                          {programWeeks.map((week, wi) => {
                            const isExpanded = programExpandedWeek === wi;
                            const hasContent = week.days.some((d: any) => d.workouts.some((w: any) => w.type && w.type !== ""));
                            const weekMiles = sumProgrammedMileage(week.days.flatMap((d: any) => d.workouts));
                            const dayTypes = week.days.map((d: any) => d.workouts[0]?.type || "").map((t: string) => t === "run" ? "R" : t === "cross" ? "X" : t === "rest" ? "-" : t === "walk" ? "W" : t === "stretching" ? "S" : t === "cycling" ? "C" : "").join(" ");
                            return (
                              <div key={wi} className={`border rounded-lg transition-all ${isExpanded ? 'border-purple-500/30 bg-primary/50' : hasContent ? 'border-white/10 bg-primary/20' : 'border-white/5 bg-primary/10 opacity-60'}`}>
                                <button type="button" onClick={() => setProgramExpandedWeek(isExpanded ? null : wi)} className="w-full flex items-center justify-between px-3 py-2 text-left">
                                  <div className="flex items-center gap-3">
                                    <span className="text-white text-xs font-bold w-16">Week {week.weekNumber}</span>
                                    {week.label && <span className="text-purple-300 text-xs">{week.label}</span>}
                                    <span className="text-gray-500 text-xs font-mono">{dayTypes}</span>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    {weekMiles > 0 && <span className="text-accent text-xs">{weekMiles.toFixed(1)} {distUnitShort}</span>}
                                    <svg className={`w-3 h-3 text-gray-500 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                                  </div>
                                </button>
                                {isExpanded && (
                                  <div className="px-3 pb-3 space-y-2 border-t border-white/5 pt-2">
                                    <div className="flex items-center gap-2 mb-2">
                                      <label className="text-gray-400 text-xs">Label:</label>
                                      <input type="text" value={week.label || ''} onChange={(e) => { const nw = [...programWeeks]; nw[wi] = { ...nw[wi], label: e.target.value }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-2 py-1 text-white text-xs flex-1 focus:outline-none focus:ring-2 focus:ring-purple-500" placeholder="e.g. Base Phase, Build, Peak, Taper, Race Week" />
                                    </div>
                                    {week.days.map((day: any, di: number) => (
                                      <div key={day.day} className="flex items-start gap-2">
                                        <span className="text-gray-400 text-xs w-12 pt-1 shrink-0">{day.day.slice(0, 3)}</span>
                                        <div className="flex-1 space-y-1">
                                          {day.workouts.map((wo: any, woi: number) => (
                                            <div key={woi}>
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <select value={wo.type || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], type: e.target.value, trainingType: e.target.value === 'rest' ? 'Rest' : '', miles: '', distanceUnit: e.target.value === 'swimming' ? undefined : adminDistanceUnit }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500 w-20">
                                                <option value="">—</option><option value="run">Run</option><option value="cross">Cross</option><option value="strength">Strength</option><option value="hiit">HIIT</option><option value="walk">Walk</option><option value="swimming">Swim</option><option value="rest">Rest</option><option value="stretching">Stretch</option><option value="cycling">Cycle</option>
                                              </select>
                                              {(wo.type === "run" || wo.type === "walk") && (
                                                <>
                                                  <select value={wo.trainingType || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], trainingType: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500">
                                                    <option value="">Subtype</option>
                                                    {wo.type === "run" ? <><option value="Easy">Easy</option><option value="LongRun">Long Run</option><option value="Intervals">Intervals</option><option value="Progressive">Progressive</option><option value="SpeedRoad">Speed Road</option><option value="SpeedTrack">Speed Track</option><option value="RacePace">Race Pace</option><option value="ClosePace">Close to Race Pace</option><option value="Trail">Trail</option></> : <><option value="WalkPower">Power</option><option value="WalkRecovery">Recovery</option></>}
                                                  </select>
                                                  <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], miles: v, distanceUnit: adminDistanceUnit }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); } }} className="w-12 bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs text-center focus:outline-none focus:ring-1 focus:ring-purple-500" placeholder={adminDistanceUnit} />
                                                </>
                                              )}
                                              {wo.type === "swimming" && (
                                                <>
                                                  <select value={wo.trainingType || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], trainingType: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500">
                                                    <option value="">Subtype</option><option value="Endurance">Endurance</option><option value="Sprint">Sprint</option><option value="Drills">Drills</option><option value="OpenWater">Open Water</option><option value="SwimRecovery">Recovery</option>
                                                  </select>
                                                  <input type="text" value={wo.miles || ''} onChange={(e) => { const v = e.target.value; if (v === "" || /^\d*\.?\d{0,2}$/.test(v)) { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], miles: v, distanceUnit: undefined }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); } }} className="w-16 bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs text-center focus:outline-none focus:ring-1 focus:ring-purple-500" placeholder="Meters" />
                                                  <span className="text-gray-400 text-xs">m</span>
                                                </>
                                              )}
                                              {wo.type === "stretching" && (
                                                <select value={wo.trainingType || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], trainingType: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500">
                                                  <option value="">Type</option><option value="FoamRoll">Foam Roll</option><option value="Stretching">Stretching</option><option value="Yoga">Yoga</option>
                                                </select>
                                              )}
                                              {wo.type === "strength" && (
                                                <select value={wo.trainingType || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], trainingType: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500">
                                                  <option value="">Type</option><option value="UpperBody">Upper Body</option><option value="LowerBody">Lower Body</option><option value="FullBody">Full Body</option><option value="Core">Core</option><option value="OlympicLifts">Olympic Lifts</option><option value="Powerlifting">Powerlifting</option>
                                                </select>
                                              )}
                                              {wo.type === "hiit" && (
                                                <select value={wo.trainingType || ""} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], trainingType: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500">
                                                  <option value="">Type</option><option value="AMRAP">AMRAP</option><option value="EMOM">EMOM</option><option value="Tabata">Tabata</option><option value="Circuit">Circuit</option><option value="Intervals">Intervals</option>
                                                </select>
                                              )}
                                              {day.workouts.length > 1 && <button type="button" onClick={() => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; nd[di] = { ...nd[di], workouts: nd[di].workouts.filter((_: any, idx: number) => idx !== woi) }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="text-red-400 text-xs hover:text-red-300">x</button>}
                                            </div>
                                            {wo.type && wo.type !== "rest" && (
                                              <div className="flex items-center gap-2 mt-1">
                                                <input type="text" value={wo.title || ''} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], title: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500 flex-1" placeholder="Title (e.g. Tempo Tuesday)" />
                                                <input type="text" value={wo.coachNotes || ''} onChange={(e) => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts]; nwo[woi] = { ...nwo[woi], coachNotes: e.target.value }; nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="bg-primary/50 border border-white/10 rounded px-1.5 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500 flex-1" placeholder="Notes (e.g. Keep conversational pace)" />
                                              </div>
                                            )}
                                            {/* Structured workout builders — same as Create Week, wired to programWeeks */}
                                            {wo.type === "run" && (
                                              <div className="mt-2">
                                                <StructuredRunBuilder
                                                  structure={(wo as any).structure || { warmUp: null, blocks: [{ blockType: "intervals", reps: "", work: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles" }, intensity: "", recovery: { type: "distance", value: "", unit: (wo.distanceUnit || adminDistanceUnit) === "km" ? "km" : "miles", recoveryType: "Jog" } }], coolDown: null }}
                                                  distanceUnit={wo.distanceUnit || adminDistanceUnit}
                                                  onChange={(structure) => {
                                                    const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts];
                                                    const woUnit = nwo[woi].distanceUnit || adminDistanceUnit;
                                                    const autoValue = calculateTotalDistance(structure, woUnit);
                                                    nwo[woi] = { ...nwo[woi], structure, miles: autoValue > 0 ? autoValue.toString() : "" };
                                                    nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw);
                                                  }}
                                                />
                                              </div>
                                            )}
                                            {(wo.type === "cross" || wo.type === "strength" || wo.type === "hiit" || wo.type === "stretching") && (
                                              <div className="mt-2">
                                                <StructuredCrossTrainingBuilder
                                                  structure={(wo as any).crossTrainingStructure || { exercises: [{ name: "", measureType: "reps", measureValue: "", weight: "", weightUnit: adminWeightUnit, sets: 3, rest: "01:00", notes: "" }] }}
                                                  weightUnit={adminWeightUnit}
                                                  exerciseLibrary={exerciseLibrary}
                                                  workoutType={wo.type}
                                                  showRounds={wo.type === "hiit"}
                                                  hiitSubtype={wo.type === "hiit" ? wo.trainingType : undefined}
                                                  onChange={(crossTrainingStructure) => {
                                                    const nw = [...programWeeks]; const nd = [...nw[wi].days]; const nwo = [...nd[di].workouts];
                                                    nwo[woi] = { ...nwo[woi], crossTrainingStructure, description: formatCrossTrainingForDisplay(crossTrainingStructure) };
                                                    nd[di] = { ...nd[di], workouts: nwo }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw);
                                                  }}
                                                />
                                              </div>
                                            )}
                                            </div>
                                          ))}
                                          <button type="button" onClick={() => { const nw = [...programWeeks]; const nd = [...nw[wi].days]; nd[di] = { ...nd[di], workouts: [...nd[di].workouts, { type: "", trainingType: "", miles: "", title: "", description: "", distanceUnit: adminDistanceUnit }] }; nw[wi] = { ...nw[wi], days: nd }; setProgramWeeks(nw); }} className="text-purple-400 text-[10px] hover:underline">+ workout</button>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex gap-3">
                        <button onClick={editingProgramId ? handleSaveEditedProgram : handleCreateProgram} disabled={!programName.trim() || savingProgram || programWeeks.length === 0} className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50">{savingProgram ? "Saving..." : editingProgramId ? "Save Changes" : "Create Program"}</button>
                        <button onClick={() => { setCreatingProgram(false); setEditingProgramId(null); setProgramName(""); setProgramWeeks([]); setProgramExpandedWeek(null); }} className="text-gray-400 text-sm">Cancel</button>
                      </div>
                    </div>
                  )}

                  {/* Program list */}
                  {programTemplates.length === 0 && !creatingProgram ? (
                    <p className="text-gray-300 text-sm">No program templates yet. Create one to define a multi-week training progression (e.g. Marathon 20-Week).</p>
                  ) : (
                    <div className="space-y-3">
                      {programTemplates.map((prog) => (
                        <div key={prog.id} className="bg-primary/30 border border-purple-500/10 rounded-xl p-4">
                          <div className="flex items-center justify-between">
                            <button onClick={() => toggleTemplateItem(prog.id)} className="flex items-center gap-2 text-left flex-1">
                              <svg className={`w-3 h-3 text-gray-500 transition-transform ${expandedTemplateItems.has(prog.id) ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                              <div>
                                <h4 className="text-white font-medium">{prog.name}</h4>
                                <p className="text-gray-400 text-xs">{prog.category && <span className="text-purple-300">{prog.category} · </span>}{prog.data.totalWeeks} weeks</p>
                              </div>
                            </button>
                            <div className="flex items-center gap-2">
                              <button onClick={() => { setCreatingProgram(false); startEditingProgram(prog); }} className="text-gray-500 hover:text-white text-xs transition-colors border border-white/10 px-3 py-1 rounded">Edit</button>
                              <button onClick={() => handleDeleteProgram(prog.id)} className="text-gray-500 hover:text-red-400 text-xs transition-colors border border-white/10 px-3 py-1 rounded">Delete</button>
                            </div>
                          </div>
                          {/* Expanded: week-by-week detailed view */}
                          {expandedTemplateItems.has(prog.id) && (
                          <div className="mt-3 space-y-1 max-h-[500px] overflow-y-auto">
                            {(prog.data.weeks || []).map((w: any, wi: number) => {
                              const weekMiles = sumProgrammedMileage((w.days || []).flatMap((d: any) => d.workouts || []));
                              const weekItemId = `${prog.id}-w${wi}`;
                              return (
                                <div key={wi} className="border border-white/5 rounded-lg">
                                  <button onClick={() => toggleTemplateItem(weekItemId)} className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-white/5 transition-colors">
                                    <div className="flex items-center gap-2">
                                      <svg className={`w-2.5 h-2.5 text-gray-500 transition-transform ${expandedTemplateItems.has(weekItemId) ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                      <span className="text-white text-xs font-bold">Week {w.weekNumber}</span>
                                      {w.label && <span className="text-purple-300 text-xs">{w.label}</span>}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {weekMiles > 0 && <span className="text-accent text-xs font-medium">{Math.round(weekMiles)} {distUnitShort}</span>}
                                      <span className="text-gray-500 text-[10px]">{w.days?.filter((d: any) => d.workouts.some((wo: any) => wo.type === 'run')).length || 0} runs</span>
                                    </div>
                                  </button>
                                  {expandedTemplateItems.has(weekItemId) && (
                                    <div className="px-3 pb-3 space-y-1.5">
                                      {(w.days || []).map((d: any, di: number) => {
                                        const wo = d.workouts?.[0] || {};
                                        return (
                                          <div key={di} className={`border-l-2 rounded-r-lg p-2 ${wo.type === 'run' ? 'border-l-accent bg-accent/5' : wo.type === 'cross' ? 'border-l-gold bg-gold/5' : wo.type === 'walk' ? 'border-l-blue-500 bg-blue-500/5' : wo.type === 'cycling' ? 'border-l-cyan-500 bg-cyan-500/5' : wo.type === 'stretching' ? 'border-l-purple-500 bg-purple-500/5' : 'border-l-green-500 bg-green-500/5'}`}>
                                            <div className="flex items-center gap-2">
                                              <span className="text-white font-heading text-[10px] uppercase w-12">{d.day?.slice(0, 3)}</span>
                                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${getTypeBadge(wo.type || 'rest')}`}>{getTypeLabel(wo.type || 'rest')}</span>
                                              {wo.trainingType && wo.trainingType !== 'Rest' && <span className="text-gray-400 text-[10px]">{getTrainingTypeLabel(wo.trainingType)}</span>}
                                              {formatProgrammedDistance(wo) && <span className="text-accent text-[10px] font-medium">{formatProgrammedDistance(wo)}</span>}
                                              {wo.title && <span className="text-white text-[10px] truncate">{wo.title}</span>}
                                            </div>
                                            {d.workouts?.length > 1 && d.workouts.slice(1).map((wo2: any, wi2: number) => (
                                              <div key={wi2} className="flex items-center gap-2 mt-1 ml-12">
                                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${getTypeBadge(wo2.type || 'rest')}`}>{getTypeLabel(wo2.type || 'rest')}</span>
                                                {wo2.trainingType && <span className="text-gray-400 text-[10px]">{getTrainingTypeLabel(wo2.trainingType)}</span>}
                                                {formatProgrammedDistance(wo2) && <span className="text-accent text-[10px]">{formatProgrammedDistance(wo2)}</span>}
                                                {wo2.title && <span className="text-white text-[10px] truncate">{wo2.title}</span>}
                                              </div>
                                            ))}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                  )}
                </div>
              </>
            ) : showApplications ? (
              <div className="p-6"><ApplicationsTab /></div>
            ) : showPackages ? (
              <div className="p-6"><PackagesManager /></div>
            ) : showManageCoaches ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-2xl uppercase text-white">Manage Coaches</h2>
                </div>

                <p className="text-gray-400 text-sm">Add new coaches and manage who has admin access to the platform.</p>

                {/* Invite New Coach */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <button
                    type="button"
                    onClick={() => setShowInviteCoachForm(v => !v)}
                    className="w-full flex items-center justify-between gap-3 text-left group"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-purple-500/20 border border-purple-500/40 text-purple-400">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                      </span>
                      <h3 className="font-heading text-sm uppercase text-purple-400">Invite New Coach</h3>
                    </div>
                    <svg className={`w-4 h-4 text-gray-400 transition-transform ${showInviteCoachForm ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </button>
                  {showInviteCoachForm && (
                  <div className="mt-4">
                  <p className="text-gray-300 text-xs mb-4">Send an invite email to a new coach. They&apos;ll set their password and get full admin access to manage clients, create weeks, send messages, etc.</p>
                  <div className="grid md:grid-cols-2 gap-4 mb-4">
                    <div>
                      <label className="text-gray-400 text-xs block mb-1">Full Name <span className="text-accent">*</span></label>
                      <input type="text" value={newCoachForm.name} onChange={(e) => setNewCoachForm({ ...newCoachForm, name: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="Coach Name" />
                    </div>
                    <div>
                      <label className="text-gray-400 text-xs block mb-1">Email <span className="text-accent">*</span></label>
                      <input type="email" value={newCoachForm.email} onChange={(e) => setNewCoachForm({ ...newCoachForm, email: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" placeholder="coach@email.com" />
                    </div>
                  </div>
                  <div className="mb-4">
                    <label className="text-gray-400 text-xs block mb-2">Client Access</label>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setNewCoachForm({ ...newCoachForm, accessLevel: "all_clients" })} className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-medium transition-colors ${newCoachForm.accessLevel === "all_clients" ? "bg-purple-500/20 border border-purple-500/40 text-purple-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                        Access All Clients
                      </button>
                      <button type="button" onClick={() => setNewCoachForm({ ...newCoachForm, accessLevel: "own_clients" })} className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-medium transition-colors ${newCoachForm.accessLevel === "own_clients" ? "bg-purple-500/20 border border-purple-500/40 text-purple-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                        Own Clients Only
                      </button>
                    </div>
                    <p className="text-gray-500 text-[10px] mt-1.5">{newCoachForm.accessLevel === "all_clients" ? "This coach will be able to view and manage all clients in the system." : "This coach can only see clients they are directly assigned to."}</p>
                  </div>
                  <div className="mb-4">
                    <label className="text-gray-400 text-xs block mb-2">Coach Role</label>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setNewCoachForm({ ...newCoachForm, coachLevel: "account_coach" })} className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-medium transition-colors ${newCoachForm.coachLevel === "account_coach" ? "bg-gold/20 border border-gold/40 text-gold" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                        Account Coach
                      </button>
                      <button type="button" onClick={() => setNewCoachForm({ ...newCoachForm, coachLevel: "coach" })} className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-medium transition-colors ${newCoachForm.coachLevel === "coach" ? "bg-gold/20 border border-gold/40 text-gold" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>
                        Coach
                      </button>
                    </div>
                    <p className="text-gray-500 text-[10px] mt-1.5">{newCoachForm.coachLevel === "account_coach" ? "Account Coaches can invite, edit, and remove other coaches." : "Coaches can only manage clients — they cannot access Manage Coaches."}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button onClick={handleInviteCoach} disabled={creatingCoach || !newCoachForm.name.trim() || !newCoachForm.email.trim()} className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-6 rounded-lg text-sm disabled:opacity-50 transition-colors">{creatingCoach ? "Sending Invite..." : "Send Invite"}</button>
                    {createCoachError && <p className="text-red-400 text-xs">{createCoachError}</p>}
                    {createCoachSuccess && <p className="text-green-400 text-xs">{createCoachSuccess}</p>}
                  </div>
                  </div>
                  )}
                </div>

                {/* Existing Coaches */}
                <div className="bg-secondary/50 border border-white/10 rounded-xl p-6">
                  <h3 className="font-heading text-sm uppercase text-gray-400 mb-4">Current Coaches ({allCoaches.length})</h3>
                  {allCoaches.length === 0 ? (
                    <p className="text-gray-500 text-sm">No coaches found. This shouldn&apos;t happen — you should see yourself here.</p>
                  ) : (
                    <div className="space-y-3">
                      {allCoaches.map(coach => {
                        const isYou = coach.id === loggedInUserId;
                        const clientCount = clients.filter(c => c.coaches.some(cc => cc.coachId === coach.id)).length;
                        const defaultCount = clients.filter(c => c.coaches.some(cc => cc.coachId === coach.id && cc.isDefault)).length;
                        const coachAccessLevel = (coach as any).accessLevel || 'all_clients';
                        const coachCoachLevel = (coach as any).coachLevel || 'account_coach';
                        const isEditing = editingCoachId === coach.id;
                        return (
                          <div key={coach.id} className="bg-primary/30 border border-white/5 rounded-xl p-4">
                            {isEditing ? (
                              /* Edit mode */
                              <div className="space-y-3">
                                <p className="text-purple-400 text-xs font-heading uppercase">Edit Coach</p>
                                <div className="grid md:grid-cols-2 gap-3">
                                  <div>
                                    <label className="text-gray-500 text-xs block mb-1">Name</label>
                                    <input type="text" value={editCoachForm.name} onChange={(e) => setEditCoachForm({ ...editCoachForm, name: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" />
                                  </div>
                                  <div>
                                    <label className="text-gray-500 text-xs block mb-1">Email</label>
                                    <input type="email" value={editCoachForm.email} onChange={(e) => setEditCoachForm({ ...editCoachForm, email: e.target.value })} className="w-full bg-primary/50 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500" />
                                  </div>
                                </div>
                                <div>
                                  <label className="text-gray-500 text-xs block mb-2">Client Access</label>
                                  <div className="flex gap-2">
                                    <button type="button" onClick={() => setEditCoachForm({ ...editCoachForm, accessLevel: "all_clients" })} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${editCoachForm.accessLevel === "all_clients" ? "bg-purple-500/20 border border-purple-500/40 text-purple-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Access All Clients</button>
                                    <button type="button" onClick={() => setEditCoachForm({ ...editCoachForm, accessLevel: "own_clients" })} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${editCoachForm.accessLevel === "own_clients" ? "bg-purple-500/20 border border-purple-500/40 text-purple-400" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Own Clients Only</button>
                                  </div>
                                </div>
                                <div>
                                  <label className="text-gray-500 text-xs block mb-2">Coach Role</label>
                                  <div className="flex gap-2">
                                    <button type="button" onClick={() => setEditCoachForm({ ...editCoachForm, coachLevel: "account_coach" })} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${editCoachForm.coachLevel === "account_coach" ? "bg-gold/20 border border-gold/40 text-gold" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Account Coach</button>
                                    <button type="button" onClick={() => setEditCoachForm({ ...editCoachForm, coachLevel: "coach" })} className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${editCoachForm.coachLevel === "coach" ? "bg-gold/20 border border-gold/40 text-gold" : "bg-primary/50 border border-white/10 text-gray-400 hover:text-white"}`}>Coach</button>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3">
                                  <button onClick={async () => { try { const res = await fetch('/api/coaches/invite', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coachId: coach.id, name: editCoachForm.name, email: editCoachForm.email, accessLevel: editCoachForm.accessLevel, coachLevel: editCoachForm.coachLevel }) }); if (res.ok) { setAllCoaches(prev => prev.map(c => c.id === coach.id ? { ...c, name: editCoachForm.name, email: editCoachForm.email, accessLevel: editCoachForm.accessLevel, coachLevel: editCoachForm.coachLevel } : c)); setEditingCoachId(null); } else { const d = await res.json().catch(() => ({})); alert(d.error || 'Failed to update coach'); } } catch { alert('Network error'); } }} className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-4 rounded-lg text-xs transition-colors">Save</button>
                                  <button onClick={() => setEditingCoachId(null)} className="text-gray-400 text-xs hover:text-white">Cancel</button>
                                </div>
                              </div>
                            ) : (
                              /* View mode */
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                  <div className="w-10 h-10 rounded-full bg-purple-500/20 flex items-center justify-center">
                                    <span className="text-purple-400 font-bold text-sm">{coach.name.charAt(0).toUpperCase()}</span>
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <p className="text-white text-sm font-medium">{coach.name}</p>
                                      {isYou && <span className="text-[10px] px-2 py-0.5 rounded-full bg-accent/20 text-accent border border-accent/30">You</span>}
                                      <span className={`text-[10px] px-2 py-0.5 rounded-full border ${coachAccessLevel === 'all_clients' ? 'bg-green-500/10 border-green-500/30 text-green-400' : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400'}`}>
                                        {coachAccessLevel === 'all_clients' ? 'All Clients' : 'Own Only'}
                                      </span>
                                      <span className={`text-[10px] px-2 py-0.5 rounded-full border ${coachCoachLevel === 'account_coach' ? 'bg-gold/10 border-gold/30 text-gold' : 'bg-blue-500/10 border-blue-500/30 text-blue-400'}`}>
                                        {coachCoachLevel === 'account_coach' ? 'Account Coach' : 'Coach'}
                                      </span>
                                    </div>
                                    <p className="text-gray-400 text-xs">{coach.email}</p>
                                    <p className="text-gray-500 text-xs mt-0.5">
                                      {clientCount > 0 ? `${clientCount} client${clientCount !== 1 ? 's' : ''} assigned` : 'No clients assigned'}
                                      {defaultCount > 0 && ` (${defaultCount} as default)`}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button onClick={() => { setEditingCoachId(coach.id); setEditCoachForm({ name: coach.name, email: coach.email, accessLevel: coachAccessLevel, coachLevel: coachCoachLevel }); }} className="text-xs text-gray-400 hover:text-purple-400 border border-white/10 hover:border-purple-500/30 px-3 py-1.5 rounded-lg transition-colors">
                                    Edit
                                  </button>
                                  {!isYou && (
                                    <button onClick={() => handleDeleteCoach(coach.id)} disabled={deletingCoachId === coach.id} className="text-xs text-gray-400 hover:text-red-400 border border-white/10 hover:border-red-500/30 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50">
                                      {deletingCoachId === coach.id ? "Removing..." : "Remove"}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Info box */}
                <div className="bg-primary/30 border border-white/5 rounded-lg p-4">
                  <p className="text-gray-400 text-xs leading-relaxed">
                    <strong className="text-white">How coaches work:</strong> When a coach is assigned to a client, they can create weekly plans, send messages, and add comments. Each coach has their own preferences (MI/KM, notifications). 
                    The <span className="text-gold">default coach</span> is the name shown to the client throughout their dashboard and in emails. You can change the default per-client from the client&apos;s header area.
                  </p>
                </div>
              </>
            ) : (
              <>
                <h2 className="font-heading text-2xl uppercase text-white">Dashboard</h2>

            {/* Overview Stats */}
            {(() => {
              // Use the same visibility logic as the sidebar: only count clients this coach can see
              const visibleClients = clients.filter(c => {
                const isMyClient = c.coaches.some((cc: any) => cc.coachId === loggedInUserId);
                // If there's only 1 coach, show all clients (unassigned ones too, since there's no one else)
                // If there are multiple coaches, unassigned clients are visible to account coaches
                return isMyClient || allCoaches.length <= 1 || (myAccessLevel !== 'own_clients' && myCoachLevel !== 'coach');
              });
              const activeVisible = visibleClients.filter(c => c.status === "active");
              return (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="bg-secondary/50 border border-white/10 rounded-xl p-4 text-center"><p className="font-heading text-2xl text-accent">{activeVisible.length}</p><p className="text-gray-400 text-xs">Active Clients</p></div>
                  <div className="bg-secondary/50 border border-white/10 rounded-xl p-4 text-center"><p className="font-heading text-2xl text-yellow-400">{activeVisible.reduce((s, c) => s + c.weeks.filter((w: any) => w.status === "draft").length, 0)}</p><p className="text-gray-400 text-xs">Drafts to Publish</p></div>
                  <div className="bg-secondary/50 border border-white/10 rounded-xl p-4 text-center"><p className="font-heading text-2xl text-green-400">{fmtMoneyAuto(activeVisible.reduce((s, c) => s + c.paid, 0))}</p><p className="text-gray-400 text-xs">Total Collected</p></div>
                  <div className="bg-secondary/50 border border-white/10 rounded-xl p-4 text-center"><p className="font-heading text-2xl text-white">{fmtMoneyAuto(activeVisible.reduce((s, c) => s + (c.owed - c.paid), 0))}</p><p className="text-gray-400 text-xs">Outstanding</p></div>
                </div>
              );
            })()}

            {/* Action Items */}
            {(() => {
              // Use the same visibility logic as the dashboard stats
              const visibleClients = clients.filter(c => {
                const isMyClient = c.coaches.some((cc: any) => cc.coachId === loggedInUserId);
                return isMyClient || allCoaches.length <= 1 || (myAccessLevel !== 'own_clients' && myCoachLevel !== 'coach');
              });
              const allDrafts = visibleClients.filter(c => c.status === "active").flatMap(c => c.weeks.filter(w => w.status === "draft").map(w => ({ client: c, week: w }))).sort((a, b) => {
                // Sort by date first
                const dateA = new Date(a.week.dateRange.split(' - ')[0] + ', ' + new Date().getFullYear());
                const dateB = new Date(b.week.dateRange.split(' - ')[0] + ', ' + new Date().getFullYear());
                if (dateA.getTime() !== dateB.getTime()) return dateA.getTime() - dateB.getTime();
                // Then alphabetically by client first name
                return a.client.name.localeCompare(b.client.name);
              });
              const unpaidClients = visibleClients.filter(c => c.status === "active" && c.owed - c.paid > 0);
              return (
                <>
                  {/* Upcoming Sessions (overdue-needing-action + next 7 days) */}
                  {upcomingSessions.length > 0 && (() => {
                    const fmtTime = (iso: string) => {
                      const m = iso.match(/T(\d{2}):(\d{2})/);
                      if (!m) return '';
                      const h = parseInt(m[1]); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 || 12;
                      return `${h12}:${m[2]} ${ap}`;
                    };
                    const now = new Date();
                    const today = new Date(); today.setHours(0, 0, 0, 0);
                    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
                    // Split overdue (scheduled, time already passed) from the rest. Overdue
                    // sessions still need the coach to mark them, so they get their own group
                    // pinned to the top of the widget.
                    const overdue = upcomingSessions
                      .filter(s => new Date(s.scheduled_at) < now)
                      .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
                    const rest = upcomingSessions.filter(s => new Date(s.scheduled_at) >= now);
                    // Group the non-overdue sessions by date
                    const groups: { dateKey: string; label: string; items: typeof upcomingSessions }[] = [];
                    for (const s of rest) {
                      const m = s.scheduled_at.match(/^(\d{4})-(\d{2})-(\d{2})/);
                      if (!m) continue;
                      const dateKey = `${m[1]}-${m[2]}-${m[3]}`;
                      let group = groups.find(g => g.dateKey === dateKey);
                      if (!group) {
                        const dObj = new Date(parseInt(m[1]), parseInt(m[2]) - 1, parseInt(m[3]));
                        let label = dObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
                        if (dObj.getTime() === today.getTime()) label = `Today · ${label}`;
                        else if (dObj.getTime() === tomorrow.getTime()) label = `Tomorrow · ${label}`;
                        group = { dateKey, label, items: [] };
                        groups.push(group);
                      }
                      group.items.push(s);
                    }
                    // Renders the action buttons + client row shared by both overdue and upcoming items.
                    const renderSessionRow = (s: typeof upcomingSessions[number], isOverdue: boolean) => {
                      const clientRow = clients.find((c: any) => c.clientId === s.client_id);
                      const m = s.scheduled_at.match(/^(\d{4})-(\d{2})-(\d{2})/);
                      const overdueDateLabel = isOverdue && m
                        ? new Date(parseInt(m[1]), parseInt(m[2]) - 1, parseInt(m[3])).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
                        : null;
                      return (
                        <div key={s.id} className={`flex items-center justify-between rounded-lg p-3 gap-2 flex-wrap ${isOverdue ? 'bg-orange-500/5 border border-orange-500/20' : 'bg-primary/30'}`}>
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="text-center flex-shrink-0 w-16">
                              <p className="text-white text-sm font-bold">{fmtTime(s.scheduled_at)}</p>
                              <p className="text-gray-500 text-xs">{s.duration_minutes} min</p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-white text-sm truncate">{s.clientName}</p>
                              <div className="flex items-center gap-2 flex-wrap">
                                {overdueDateLabel && <span className="text-orange-400 text-xs font-medium">{overdueDateLabel}</span>}
                                {s.session_type && <span className="text-gray-400 text-xs">{s.session_type}</span>}
                                {s.location && <span className="text-gray-500 text-xs truncate">📍 {s.location}</span>}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <button onClick={() => dashboardMarkSession(s.id, 'completed')} title="Mark Complete" className="p-1.5 rounded-lg bg-green-500/10 text-green-400 hover:bg-green-500/20 transition-colors">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                            </button>
                            <button onClick={() => dashboardMarkSession(s.id, 'no_show')} title="No-Show" className="p-1.5 rounded-lg bg-yellow-500/10 text-yellow-400 hover:bg-yellow-500/20 transition-colors">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                            </button>
                            <button onClick={() => dashboardMarkSession(s.id, 'cancelled_charged')} title="Cancel (charged)" className="p-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                            <button onClick={() => dashboardMarkSession(s.id, 'cancelled_no_charge')} title="Cancel (no charge)" className="p-1.5 rounded-lg bg-gray-500/10 text-gray-400 hover:bg-gray-500/20 transition-colors">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                            </button>
                            {clientRow && (
                              <button onClick={() => { setSelectedClient(clientRow.id); setClientTab('sessions'); }} title="Open" className="p-1.5 rounded-lg bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white transition-colors">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    };
                    return (
                      <div className="bg-secondary/50 border border-blue-500/20 rounded-xl p-5">
                        <h3 className="font-heading text-sm uppercase text-blue-400 mb-3">🏋️ Upcoming Sessions ({upcomingSessions.length})</h3>
                        <div className="space-y-4">
                          {/* Overdue sessions needing action */}
                          {overdue.length > 0 && (
                            <div className="bg-orange-500/5 border border-orange-500/30 rounded-xl p-3">
                              <p className="text-orange-400 text-xs font-heading uppercase mb-2">⏰ Needs Action · Overdue ({overdue.length})</p>
                              <p className="text-gray-400 text-xs mb-2">These sessions&apos; times have passed but haven&apos;t been marked yet.</p>
                              <div className="space-y-2">
                                {overdue.map((s) => renderSessionRow(s, true))}
                              </div>
                            </div>
                          )}
                          {groups.map((group) => (
                            <div key={group.dateKey}>
                              <p className="text-gray-400 text-xs font-heading uppercase mb-2">{group.label}</p>
                              <div className="space-y-2">
                                {group.items.map((s) => renderSessionRow(s, false))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Drafts Ready to Publish */}
                  {allDrafts.length > 0 && (
                    <div className="bg-secondary/50 border border-yellow-500/20 rounded-xl p-5">
                      <h3 className="font-heading text-sm uppercase text-yellow-400 mb-3">Drafts Ready to Publish ({allDrafts.length})</h3>
                      <div className="space-y-2">
                        {(showAllDrafts ? allDrafts : allDrafts.slice(0, 3)).map((item, i) => (
                          <div key={i} className="flex items-center justify-between bg-primary/30 rounded-lg p-3">
                            <div className="flex items-center gap-3">
                              <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-gray-400 overflow-hidden flex-shrink-0">
                                {(item.client.avatarUrl || item.client.stravaProfileUrl) ? (
                                  <img src={(item.client.avatarUrl || item.client.stravaProfileUrl)!} alt={item.client.name} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'flex'); }} />
                                ) : null}
                                <span className={`${(item.client.avatarUrl || item.client.stravaProfileUrl) ? 'hidden' : 'flex'} items-center justify-center w-full h-full`}>{item.client.name.charAt(0)}</span>
                              </div>
                              <div><p className="text-white text-sm">{item.client.name}</p><p className="text-gray-300 text-xs">{item.week.dateRange} &mdash; {item.week.focus} &bull; <span className="text-white">{sumProgrammedMileage(item.week.workouts).toFixed(2)} {distUnitShort}</span></p></div>
                            </div>
                            <div className="flex gap-2">
                              <button onClick={() => { setSelectedClient(item.client.id); setClientTab("drafts"); }} className="text-gray-400 hover:text-white text-xs border border-white/10 px-3 py-1 rounded">View</button>
                              <button onClick={() => { const updated = clients.map(c => { if (c.id === item.client.id) { return { ...c, weeks: c.weeks.map(w => w.weekId === item.week.weekId ? { ...w, status: "published" as const } : w) }; } return c; }); setClients(updated); }} className="bg-green-600 hover:bg-green-700 text-white text-xs px-3 py-1 rounded font-bold">Publish</button>
                            </div>
                          </div>
                        ))}
                      </div>
                      {allDrafts.length > 3 && !showAllDrafts && (
                        <button onClick={() => setShowAllDrafts(true)} className="w-full mt-3 text-yellow-400 hover:text-yellow-300 text-xs font-medium py-2 border border-yellow-500/20 rounded-lg hover:bg-yellow-500/5 transition-colors">Show all {allDrafts.length} drafts</button>
                      )}
                      {showAllDrafts && allDrafts.length > 3 && (
                        <button onClick={() => setShowAllDrafts(false)} className="w-full mt-3 text-gray-400 hover:text-white text-xs py-2 transition-colors">Show less</button>
                      )}
                    </div>
                  )}



                  {/* Pending Session Requests */}
                  {pendingRequests.length > 0 && (
                    <div className="bg-secondary/50 border border-yellow-500/30 rounded-xl p-5">
                      <h3 className="font-heading text-sm uppercase text-yellow-400 mb-3">⚠️ Session Requests ({pendingRequests.length})</h3>
                      <div className="space-y-2">
                        {pendingRequests.map((req) => {
                          const fmtDt = (iso: string | null | undefined) => {
                            if (!iso) return '';
                            const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
                            if (!m) return new Date(iso).toLocaleString();
                            const [, yy, mm, dd, hh, mi] = m;
                            const dObj = new Date(parseInt(yy), parseInt(mm) - 1, parseInt(dd));
                            const wd = dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
                            const h = parseInt(hh); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 || 12;
                            return `${wd} at ${h12}:${mi} ${ap}`;
                          };
                          // Find the client id (clients use .id from clients table; match on clientId)
                          const clientRow = clients.find((c: any) => c.clientId === req.client_id);
                          return (
                            <div key={req.id} className={`bg-primary/30 rounded-lg p-3 border ${req.request_type === 'cancel' ? 'border-red-500/20' : 'border-yellow-500/20'}`}>
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div>
                                  <p className="text-white text-sm">
                                    <span className="font-medium">{req.clientName || 'Client'}</span>
                                    <span className={`ml-2 text-xs px-1.5 py-0.5 rounded ${req.request_type === 'cancel' ? 'bg-red-500/20 text-red-400' : 'bg-yellow-500/20 text-yellow-400'}`}>
                                      {req.request_type === 'cancel' ? 'Cancel' : 'Reschedule'}
                                    </span>
                                  </p>
                                  <p className="text-gray-400 text-xs mt-0.5">Session: {fmtDt(req.sessionScheduledAt)}</p>
                                  {req.request_type === 'reschedule' && req.preferred_datetime && (
                                    <p className="text-gray-300 text-xs">Prefers: {fmtDt(req.preferred_datetime)}</p>
                                  )}
                                  {req.note && <p className="text-gray-400 text-xs italic mt-0.5">&ldquo;{req.note}&rdquo;</p>}
                                </div>
                                <div className="flex gap-2">
                                  {clientRow && (
                                    <button onClick={() => { setSelectedClient(clientRow.id); setClientTab('sessions'); }} className="text-gray-400 hover:text-white text-xs border border-white/10 px-3 py-1 rounded">View</button>
                                  )}
                                  <button onClick={() => resolvePendingRequest(req.id)} className="text-gray-400 hover:text-white text-xs border border-white/10 px-3 py-1 rounded">Dismiss</button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Unread Messages */}
                  {totalUnread > 0 && (
                    <div className="bg-secondary/50 border border-accent/20 rounded-xl p-5">
                      <h3 className="font-heading text-sm uppercase text-accent mb-3">Unread Messages ({totalUnread})</h3>
                      <div className="space-y-2">
                        {clients.filter(c => unreadByClient[c.id] > 0).map((c) => (
                          <button key={c.id} onClick={() => { setSelectedClient(c.id); setClientTab("messages"); }} className="w-full flex items-center justify-between bg-primary/30 rounded-lg p-3 hover:bg-white/5 transition-colors text-left">
                            <div className="flex items-center gap-3">
                              <div className="w-7 h-7 rounded-full bg-accent/20 flex items-center justify-center text-xs font-bold text-accent overflow-hidden flex-shrink-0">
                                {(c.avatarUrl || c.stravaProfileUrl) ? (
                                  <img src={(c.avatarUrl || c.stravaProfileUrl)!} alt={c.name} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'flex'); }} />
                                ) : null}
                                <span className={`${(c.avatarUrl || c.stravaProfileUrl) ? 'hidden' : 'flex'} items-center justify-center w-full h-full`}>{c.name.charAt(0)}</span>
                              </div>
                              <p className="text-white text-sm">{c.name}</p>
                            </div>
                            <span className="bg-accent text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center">{unreadByClient[c.id]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Payment Overview */}
                  {unpaidClients.length > 0 && (
                    <div className="bg-secondary/50 border border-white/10 rounded-xl p-5">
                      <h3 className="font-heading text-sm uppercase text-gray-400 mb-3">Outstanding Payments ({unpaidClients.length})</h3>
                      <div className="space-y-2">
                        {(showAllPayments ? unpaidClients : unpaidClients.slice(0, 3)).map((c) => (
                          <button key={c.id} onClick={() => { setSelectedClient(c.id); setClientTab("account"); }} className="w-full flex items-center justify-between bg-primary/30 rounded-lg p-3 hover:bg-white/5 transition-colors text-left">
                            <div className="flex items-center gap-3">
                              <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-gray-400 overflow-hidden flex-shrink-0">
                                {(c.avatarUrl || c.stravaProfileUrl) ? (
                                  <img src={(c.avatarUrl || c.stravaProfileUrl)!} alt={c.name} className="w-7 h-7 rounded-full object-cover" referrerPolicy="no-referrer" onError={(e) => { const el = e.target as HTMLImageElement; el.style.display = 'none'; el.nextElementSibling && ((el.nextElementSibling as HTMLElement).style.display = 'flex'); }} />
                                ) : null}
                                <span className={`${(c.avatarUrl || c.stravaProfileUrl) ? 'hidden' : 'flex'} items-center justify-center w-full h-full`}>{c.name.charAt(0)}</span>
                              </div>
                              <p className="text-white text-sm">{c.name}</p>
                            </div>
                            <div className="text-right"><p className="text-white text-sm font-medium">{fmtMoney(c.owed - c.paid, 0)} due</p><p className="text-gray-300 text-xs">{fmtMoneyAuto(c.paid)}/{fmtMoneyAuto(c.owed)} paid</p></div>
                          </button>
                        ))}
                      </div>
                      {unpaidClients.length > 3 && !showAllPayments && (
                        <button onClick={() => setShowAllPayments(true)} className="w-full mt-3 text-gray-400 hover:text-white text-xs font-medium py-2 border border-white/10 rounded-lg hover:bg-white/5 transition-colors">Show all {unpaidClients.length} outstanding</button>
                      )}
                      {showAllPayments && unpaidClients.length > 3 && (
                        <button onClick={() => setShowAllPayments(false)} className="w-full mt-3 text-gray-400 hover:text-white text-xs py-2 transition-colors">Show less</button>
                      )}
                    </div>
                  )}
                </>
              );
            })()}


              </>
            )}
          </div>
        )}
      </main>

      {/* Create Client Modal — Mobile Full-Screen Overlay (outside main so it's always rendered) */}
      {showCreateClient && (
        <div className="md:hidden fixed inset-0 z-50 bg-primary overflow-y-auto">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="font-heading text-xl uppercase text-accent">New Client</h3>
              <button onClick={() => setShowCreateClient(false)} className="text-gray-400 hover:text-white p-2 -mr-2">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <p className="text-gray-400 text-sm mb-6">This will send an invite email. Once they accept, create a plan for them in the Account tab.</p>
            <div className="space-y-5">
              <div><label className="text-gray-400 text-sm block mb-2">Full Name <span className="text-accent">*</span></label><input type="text" value={newClientForm.name} onChange={(e) => setNewClientForm({ ...newClientForm, name: e.target.value })} className="w-full bg-secondary border border-white/10 rounded-lg px-4 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="Sarah Miller" /></div>
              <div><label className="text-gray-400 text-sm block mb-2">Email <span className="text-accent">*</span></label><input type="email" value={newClientForm.email} onChange={(e) => setNewClientForm({ ...newClientForm, email: e.target.value })} className="w-full bg-secondary border border-white/10 rounded-lg px-4 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent" placeholder="client@email.com" /></div>
              <div><label className="text-gray-400 text-sm block mb-2">Gender <span className="text-accent">*</span></label><select value={newClientForm.gender} onChange={(e) => setNewClientForm({ ...newClientForm, gender: e.target.value as "female" | "male" })} className="w-full bg-secondary border border-white/10 rounded-lg px-4 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"><option value="female">Female</option><option value="male">Male</option></select></div>
              <div><label className="text-gray-400 text-sm block mb-2">Birthday <span className="text-accent">*</span></label>
                <div className="flex gap-2">
                  <select value={newClientForm.birthday ? newClientForm.birthday.split('-')[1] : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[1] = e.target.value; setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="flex-1 bg-secondary border border-white/10 rounded-lg px-3 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Month</option>
                    {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
                  </select>
                  <select value={newClientForm.birthday ? String(parseInt(newClientForm.birthday.split('-')[2])) : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[2] = e.target.value.padStart(2, '0'); setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="w-16 bg-secondary border border-white/10 rounded-lg px-2 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Day</option>
                    {Array.from({length: 31}, (_, i) => <option key={i+1} value={(i+1).toString()}>{i+1}</option>)}
                  </select>
                  <select value={newClientForm.birthday ? newClientForm.birthday.split('-')[0] : ''} onChange={(e) => { const parts = newClientForm.birthday ? newClientForm.birthday.split('-') : ['1990', '01', '01']; parts[0] = e.target.value; setNewClientForm({ ...newClientForm, birthday: parts.join('-') }); }} className="w-20 bg-secondary border border-white/10 rounded-lg px-2 py-3 text-white text-base focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent">
                    <option value="" disabled>Year</option>
                    {Array.from({length: 80}, (_, i) => { const y = new Date().getFullYear() - 12 - i; return <option key={y} value={y.toString()}>{y}</option>; })}
                  </select>
                </div>
              </div>
            </div>
            {/* Cycle tracking checkbox — only shows when gender is Female */}
            {newClientForm.gender === 'female' && (
            <div className="flex items-center gap-3 mt-5">
              <button type="button" onClick={() => setNewClientForm({ ...newClientForm, trackCycle: !newClientForm.trackCycle })} className={`w-6 h-6 rounded border-2 flex items-center justify-center transition-all flex-shrink-0 ${newClientForm.trackCycle ? "bg-accent border-accent" : "border-gray-500 hover:border-accent"}`}>{newClientForm.trackCycle && <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}</button>
              <div>
                <span className="text-white text-sm">Track menstrual cycle</span>
                <p className="text-gray-500 text-xs">Client will be asked to consent on first login</p>
              </div>
            </div>
            )}
            <div className="mt-8 space-y-3">
              <button onClick={handleCreateClient} disabled={createLoading || !newClientForm.name || !newClientForm.email || !newClientForm.birthday} className="w-full bg-accent hover:bg-orange-700 text-white font-bold py-3 px-6 rounded-lg text-base disabled:opacity-50">{createLoading ? "Creating..." : "Create Account & Send Invite"}</button>
              <button onClick={() => setShowCreateClient(false)} className="w-full text-gray-400 hover:text-white text-sm py-2">Cancel</button>
            </div>
            {createError && <p role="alert" className="text-red-400 text-sm mt-3">{createError}</p>}
          </div>
        </div>
      )}

      {/* AI Coach Assistant — DISABLED (cost savings, re-enable later) */}
    </div>
  );
}

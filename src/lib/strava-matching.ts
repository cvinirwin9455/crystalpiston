// Strava smart matching logic
// Determines the best match between a Strava activity and programmed/client workouts

export interface MatchCandidate {
  id: string;
  type: 'programmed' | 'client';
  day: string;
  workoutType: string;
  trainingType: string | null;
  miles: number | null;
  title: string | null;
  completed: boolean;
  // True when part of the programmed workout is set by time (e.g. "4 x 4min w/ 1.5min jog").
  // Those minutes add no distance, so `miles` is only the minimum the athlete will cover.
  distanceIsMinimum?: boolean;
}

// Does a programmed workout structure have any part measured by time rather than distance?
export function hasTimedSegments(structure: any): boolean {
  if (!structure || typeof structure !== 'object') return false;
  const isTimed = (seg: any) => !!seg && seg.type === 'time' && String(seg.value ?? '').trim() !== '' && Number(seg.value) > 0;
  if (isTimed(structure.warmUp) || isTimed(structure.coolDown)) return true;
  for (const block of Array.isArray(structure.blocks) ? structure.blocks : []) {
    if (isTimed(block?.work)) return true;
    if (block?.recoveryEnabled !== false && isTimed(block?.recovery)) return true;
  }
  return false;
}

export interface MatchResult {
  candidateId: string | null;
  candidateType: 'programmed' | 'client' | null;
  confidence: number; // 0-100
  reasons: string[];
}

export function findBestMatch(
  stravaType: string,
  stravaMiles: number,
  stravaDuration: string | null,
  stravaDay: string,
  stravaTrainingType: string | null,
  candidates: MatchCandidate[]
): MatchResult {
  // Never auto-match tiny distance-based activities (likely accidental
  // start/stop, a watch that "couldn't stop", or a brief GPS blip). A real
  // programmed run/walk/ride is never a quarter mile. Non-distance types
  // (stretching, strength, cross) are fine with 0 distance.
  const distanceTypes = ['run', 'walk', 'cycling'];
  if (distanceTypes.includes(stravaType) && stravaMiles <= 0.25) {
    return { candidateId: null, candidateType: null, confidence: 0, reasons: ['Activity distance too small — likely accidental start/stop'] };
  }

  // Filter to same day only
  const sameDayCandidates = candidates.filter(c => c.day === stravaDay && !c.completed);

  if (sameDayCandidates.length === 0) {
    return { candidateId: null, candidateType: null, confidence: 0, reasons: ['No unmatched workouts on this day'] };
  }

  let bestMatch: MatchCandidate | null = null;
  let bestScore = 0;
  let bestReasons: string[] = [];

  for (const candidate of sameDayCandidates) {
    let score = 0;
    const reasons: string[] = [];

    // 1. Type match (most important) — 40 points
    if (isSameWorkoutType(stravaType, candidate.workoutType)) {
      score += 40;
      reasons.push('Same workout type');
    } else {
      // If types don't match at all, this is unlikely a match
      continue;
    }

    // 2. Distance match — up to 30 points
    if (candidate.miles && stravaMiles > 0) {
      const distanceRatio = Math.min(stravaMiles, candidate.miles) / Math.max(stravaMiles, candidate.miles);
      // A plan with timed parts only fixes a minimum distance, so running further than it
      // is expected, not a mismatch. (Shorter runs are still compared normally below.)
      if (candidate.distanceIsMinimum && stravaMiles >= candidate.miles) {
        // Worth as much as a close distance match: for a workout with timed parts, running at
        // least the minimum is exactly what a correct run looks like, so a single run on the
        // day completes it (65 points was only a suggestion that nobody could act on).
        score += 25;
        reasons.push(`Distance at least the programmed minimum (${stravaMiles.toFixed(1)} vs ${candidate.miles.toFixed(1)}+ mi, plan has timed parts)`);
      } else {
        // For distance-based types, a wildly wrong distance DISQUALIFIES the match.
        // A programmed 10mi run should never match a 0.1mi (or 30mi) activity just
        // because the type lines up. Require the distances to be at least roughly
        // comparable (within ~2x) before a distance-type candidate is considered.
        if (distanceTypes.includes(stravaType) && distanceRatio < 0.5) {
          reasons.push(`Distance too different (${stravaMiles.toFixed(1)} vs ${candidate.miles.toFixed(1)} mi) — skipping`);
          continue;
        }
        if (distanceRatio >= 0.8) {
          // Within 20% — strong match
          score += 30;
          reasons.push(`Distance close (${stravaMiles.toFixed(1)} vs ${candidate.miles.toFixed(1)} mi)`);
        } else if (distanceRatio >= 0.6) {
          // Within 40% — moderate match
          score += 15;
          reasons.push(`Distance somewhat close (${stravaMiles.toFixed(1)} vs ${candidate.miles.toFixed(1)} mi)`);
        } else {
          // Far off (but still within the 0.5 floor for distance types) — weak signal
          score += 5;
          reasons.push(`Distance differs (${stravaMiles.toFixed(1)} vs ${candidate.miles.toFixed(1)} mi)`);
        }
      }
    } else if (!candidate.miles && stravaMiles > 0) {
      // No programmed miles (e.g. cross training) but Strava has distance
      // For non-distance types (cross/strength/stretching), this is still a good match
      const nonDistanceTypes = ['cross', 'strength', 'stretching'];
      if (nonDistanceTypes.includes(candidate.workoutType)) {
        score += 20;
        reasons.push('Non-distance workout type — distance irrelevant');
      } else {
        score += 10;
        reasons.push('No distance programmed to compare');
      }
    } else if (!candidate.miles && stravaMiles === 0) {
      // No distance on either side (non-distance types like strength/cross/stretching)
      // This is expected — give stronger credit since type match is all we have
      score += 20;
      reasons.push('Non-distance workout type matched');
    }

    // 3. Training type match — up to 20 points
    if (stravaTrainingType && candidate.trainingType) {
      if (stravaTrainingType === candidate.trainingType) {
        score += 20;
        reasons.push('Training subtype matches');
      } else if (isRelatedTrainingType(stravaTrainingType, candidate.trainingType)) {
        score += 10;
        reasons.push('Training subtype related');
      }
    } else if (!candidate.trainingType) {
      // No specific training type required — give partial credit
      score += 5;
    }

    // 4. Only unmatched workout on this day of same type — bonus 10 points
    const sameTypeSameDay = sameDayCandidates.filter(c => isSameWorkoutType(stravaType, c.workoutType));
    if (sameTypeSameDay.length === 1) {
      score += 10;
      reasons.push('Only workout of this type today');
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = candidate;
      bestReasons = reasons;
    }
  }

  if (!bestMatch || bestScore < 40) {
    return { candidateId: null, candidateType: null, confidence: 0, reasons: ['No confident match found'] };
  }

  // Convert score to confidence percentage (max possible = 100)
  const confidence = Math.min(100, bestScore);

  return {
    candidateId: bestMatch.id,
    candidateType: bestMatch.type,
    confidence,
    reasons: bestReasons,
  };
}

// Does this Strava link stand in for a finished workout when the week is shown?
//  - 'matched' always does.
//  - 'suggested' is only a question ("is this your workout?"). It counts only once the
//    workout has been logged anyway (the athlete completed it by hand). Until then the run
//    must stay visible so the athlete can answer the question, and the workout must not be
//    shown as synced with Strava.
export function stravaLinkCountsAsMatch(
  sa: { match_status?: string | null; matched_workout_id?: string | null },
  workoutHasLog: boolean
): boolean {
  if (!sa.matched_workout_id) return false;
  if (sa.match_status === 'matched') return true;
  return sa.match_status === 'suggested' && workoutHasLog;
}

// Check if Strava type matches our workout type
function isSameWorkoutType(stravaType: string, candidateType: string): boolean {
  // Direct match
  if (stravaType === candidateType) return true;

  // Strava "run" matches programmed "run"
  if (stravaType === 'run' && candidateType === 'run') return true;
  if (stravaType === 'walk' && candidateType === 'walk') return true;
  if (stravaType === 'cycling' && candidateType === 'cycling') return true;

  // Cross training variants
  if (stravaType === 'cross' && (candidateType === 'cross' || candidateType === 'strength')) return true;
  if (stravaType === 'strength' && (candidateType === 'cross' || candidateType === 'strength')) return true;
  if (stravaType === 'stretching' && candidateType === 'stretching') return true;

  return false;
}

// Check if training types are related (not exact match but close)
function isRelatedTrainingType(a: string, b: string): boolean {
  const easyTypes = ['Easy', 'Recovery', 'LongRun'];
  // 'Intervals' is what a run flagged as a "Workout" on Strava becomes.
  const speedTypes = ['Tempo', 'Threshold', 'RacePace', 'ClosePace', 'SpeedRoad', 'SpeedTrack', 'Fartlek', 'TimeTrial', 'Intervals'];
  const trailTypes = ['Trail', 'Hills'];

  if (easyTypes.includes(a) && easyTypes.includes(b)) return true;
  if (speedTypes.includes(a) && speedTypes.includes(b)) return true;
  if (trailTypes.includes(a) && trailTypes.includes(b)) return true;

  return false;
}

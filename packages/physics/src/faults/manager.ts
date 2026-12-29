// SPDX-License-Identifier: AGPL-3.0-only
// Failure model injection, hidden-fault student diagnosis, and repair tracking.

import type { CircuitPage, FaultInjection, FaultType } from '../../../core/src/types.ts';

export interface DiagnosisAttempt {
  timestampS: number;
  componentId: string;
  suspectedFault: FaultType;
  correct: boolean;
  repaired: boolean;
}

export interface DiagnosisSummary {
  totalFaults: number;
  repairedFaults: number;
  remainingHiddenFaults: number;
  attempts: DiagnosisAttempt[];
  scorePct: number;
}

export class FaultManager {
  private faults = new Map<string, FaultInjection>();
  private attempts: DiagnosisAttempt[] = [];
  private diagnosisMode = false;

  constructor(initialFaults: FaultInjection[] = []) {
    this.loadFaults(initialFaults);
  }

  loadFaults(faults: FaultInjection[]): void {
    this.faults.clear();
    for (const f of faults) {
      this.faults.set(f.id, { ...f });
    }
    this.attempts = [];
  }

  setDiagnosisMode(enabled: boolean): void {
    this.diagnosisMode = enabled;
  }

  isDiagnosisMode(): boolean {
    return this.diagnosisMode;
  }

  addFault(fault: FaultInjection): void {
    this.faults.set(fault.id, { ...fault });
  }

  removeFault(faultId: string): void {
    this.faults.delete(faultId);
  }

  toggleFault(faultId: string, active: boolean): void {
    const f = this.faults.get(faultId);
    if (f) {
      f.active = active;
      if (active) f.repaired = false;
    }
  }

  /** Returns all faults (masks hidden fault details when student diagnosisMode is active). */
  listFaults(includeHiddenDetails = false): FaultInjection[] {
    const list: FaultInjection[] = [];
    for (const f of this.faults.values()) {
      if (this.diagnosisMode && f.hidden && !f.repaired && !includeHiddenDetails) {
        continue;
      }
      list.push({ ...f });
    }
    return list;
  }

  /** Returns active, unrepaired faults mapped by componentId for physics solvers. */
  getActiveFaultsByComponent(): Map<string, FaultInjection[]> {
    const byComp = new Map<string, FaultInjection[]>();
    for (const f of this.faults.values()) {
      if (!f.active || f.repaired) continue;
      const arr = byComp.get(f.componentId) ?? [];
      arr.push(f);
      byComp.set(f.componentId, arr);
    }
    return byComp;
  }

  /** Attempts to diagnose and repair a component in training/diagnosis mode. */
  attemptRepair(componentId: string, suspectedFault: FaultType, timeS: number): DiagnosisAttempt {
    let matched: FaultInjection | undefined;
    for (const f of this.faults.values()) {
      if (f.componentId === componentId && f.active && !f.repaired && f.faultType === suspectedFault) {
        matched = f;
        break;
      }
    }
    if (matched) {
      matched.repaired = true;
      matched.active = false;
      const attempt: DiagnosisAttempt = {
        timestampS: timeS,
        componentId,
        suspectedFault,
        correct: true,
        repaired: true,
      };
      this.attempts.push(attempt);
      return attempt;
    }
    const attempt: DiagnosisAttempt = {
      timestampS: timeS,
      componentId,
      suspectedFault,
      correct: false,
      repaired: false,
    };
    this.attempts.push(attempt);
    return attempt;
  }

  /** Repairs all active faults on a component directly (instructor or post-inspection action). */
  repairComponent(componentId: string): number {
    let count = 0;
    for (const f of this.faults.values()) {
      if (f.componentId === componentId && f.active && !f.repaired) {
        f.repaired = true;
        f.active = false;
        count++;
      }
    }
    return count;
  }

  resetAllRepairs(): void {
    for (const f of this.faults.values()) {
      if (f.repaired) {
        f.repaired = false;
        f.active = true;
      }
    }
    this.attempts = [];
  }

  getSummary(): DiagnosisSummary {
    const total = this.faults.size;
    let repaired = 0;
    let remainingHidden = 0;
    for (const f of this.faults.values()) {
      if (f.repaired) repaired++;
      else if (f.active && f.hidden) remainingHidden++;
    }
    const wrongAttempts = this.attempts.filter((a) => !a.correct).length;
    const baseScore = total === 0 ? 100 : (repaired / total) * 100;
    const penalty = wrongAttempts * 10;
    return {
      totalFaults: total,
      repairedFaults: repaired,
      remainingHiddenFaults: remainingHidden,
      attempts: [...this.attempts],
      scorePct: Math.max(0, Math.round(baseScore - penalty)),
    };
  }

  syncToPage(page: CircuitPage): void {
    page.faults = Array.from(this.faults.values()).map((f) => ({ ...f }));
  }
}

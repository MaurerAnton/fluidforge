// SPDX-License-Identifier: AGPL-3.0-only
// Immutable snapshot-based Undo/Redo history manager for FluidForge projects.

export interface HistoryEntry<T> {
  label: string;
  timestamp: number;
  state: T;
}

export class HistoryManager<T> {
  private undoStack: HistoryEntry<T>[] = [];
  private redoStack: HistoryEntry<T>[] = [];
  private current: HistoryEntry<T>;
  private readonly maxDepth: number;
  private readonly cloneFn: (value: T) => T;
  private batchDepth = 0;
  private batchInitial: HistoryEntry<T> | null = null;
  private batchLabel = '';

  constructor(initialState: T, options?: { maxDepth?: number; clone?: (v: T) => T }) {
    this.maxDepth = options?.maxDepth ?? 100;
    this.cloneFn = options?.clone ?? ((v: T) => structuredClone(v));
    this.current = {
      label: 'Initial state',
      timestamp: Date.now(),
      state: this.cloneFn(initialState),
    };
  }

  getState(): T {
    return this.cloneFn(this.current.state);
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getUndoLabel(): string | null {
    return this.undoStack.length > 0 ? this.current.label : null;
  }

  getRedoLabel(): string | null {
    return this.redoStack.length > 0 ? (this.redoStack[this.redoStack.length - 1]?.label ?? null) : null;
  }

  push(nextState: T, label: string): void {
    const nextEntry: HistoryEntry<T> = {
      label,
      timestamp: Date.now(),
      state: this.cloneFn(nextState),
    };

    if (this.batchDepth > 0) {
      this.current = nextEntry;
      return;
    }

    this.undoStack.push(this.current);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.current = nextEntry;
    this.redoStack = [];
  }

  beginTransaction(label: string): void {
    if (this.batchDepth === 0) {
      this.batchInitial = this.current;
      this.batchLabel = label;
    }
    this.batchDepth++;
  }

  commitTransaction(): void {
    if (this.batchDepth === 0) return;
    this.batchDepth--;
    if (this.batchDepth === 0 && this.batchInitial) {
      if (this.current !== this.batchInitial) {
        this.undoStack.push(this.batchInitial);
        if (this.undoStack.length > this.maxDepth) {
          this.undoStack.shift();
        }
        this.current = { ...this.current, label: this.batchLabel || this.current.label };
        this.redoStack = [];
      }
      this.batchInitial = null;
      this.batchLabel = '';
    }
  }

  rollbackTransaction(): T {
    if (this.batchInitial) {
      this.current = this.batchInitial;
      this.batchInitial = null;
      this.batchLabel = '';
    }
    this.batchDepth = 0;
    return this.getState();
  }

  undo(): T | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(this.current);
    this.current = prev;
    return this.getState();
  }

  redo(): T | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(this.current);
    this.current = next;
    return this.getState();
  }

  clear(newInitialState?: T): void {
    this.undoStack = [];
    this.redoStack = [];
    this.batchDepth = 0;
    this.batchInitial = null;
    if (newInitialState !== undefined) {
      this.current = {
        label: 'Initial state',
        timestamp: Date.now(),
        state: this.cloneFn(newInitialState),
      };
    }
  }

  getDepth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }
}

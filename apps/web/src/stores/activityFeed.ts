import { create } from "zustand";

export interface ActivityEvent {
  id: string;
  timestamp: string;
  category: "workflow" | "stock" | "alert" | "release";
  title: string;
  description: string;
  severity: "normal" | "warning" | "critical";
  actor: string;
  read: boolean;
}

interface ActivityState {
  events: ActivityEvent[];
  streaming: boolean;
  soundEnabled: boolean;
  addEvent: (event: Omit<ActivityEvent, "id" | "timestamp" | "read">) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clearAll: () => void;
  toggleStreaming: () => void;
  toggleSound: () => void;
}

export const useActivityStore = create<ActivityState>((set) => {
  return {
    events: [],
    streaming: true,
    soundEnabled: true,
    addEvent: (data) => {
      const newEvt: ActivityEvent = {
        ...data,
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        read: false,
      };
      set((state) => ({
        events: [newEvt, ...state.events].slice(0, 50),
      }));
    },
    markRead: (id) => {
      set((state) => ({
        events: state.events.map((e) => (e.id === id ? { ...e, read: true } : e)),
      }));
    },
    markAllRead: () => {
      set((state) => ({
        events: state.events.map((e) => ({ ...e, read: true })),
      }));
    },
    clearAll: () => {
      set({ events: [] });
    },
    toggleStreaming: () => {
      set((state) => ({ streaming: !state.streaming }));
    },
    toggleSound: () => {
      set((state) => ({ soundEnabled: !state.soundEnabled }));
    },
  };
});

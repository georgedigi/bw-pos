import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

type CardState = {
  /** This counter's name for the card phone ("Counter 1"); empty until registered. Kept per browser. */
  till_name: string;
  set_till_name: (name: string) => void;
  /**
   * A card request is open on the phone (sent, being tapped, or being checked).
   * While true the sale must not be completed or abandoned: the customer could
   * be charged with no sale. Not kept across reloads; the panel finds the
   * request again from the ERP.
   */
  waiting: boolean;
  set_waiting: (waiting: boolean) => void;
};

export const useCardStore = create<CardState>()(
  persist(
    (set) => ({
      till_name: "",
      set_till_name: (name) => set({ till_name: name }),
      waiting: false,
      set_waiting: (waiting) => set({ waiting }),
    }),
    {
      name: "bw-pos.card-terminal",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ till_name: s.till_name }),
    },
  ),
);

/** "Can the sale move on?" — false while a card payment is still open on the phone. */
export const card_payment_blocks = () => useCardStore.getState().waiting;

export type Draft = {
  id: string;
  amount: string;
  selectedCategory: string | null;
  notes: string;
  pending: boolean;
};

export function newDraft(): Draft {
  return { id: crypto.randomUUID(), amount: '', selectedCategory: null, notes: '', pending: false };
}

const key = (user: string) => 'expense-draft:' + user;

export function loadDraft(user: string): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(key(user)) || 'null');
    if (typeof saved?.id === 'string' && typeof saved.amount === 'string' &&
        typeof saved.notes === 'string' && typeof saved.pending === 'boolean' &&
        (saved.selectedCategory === null || typeof saved.selectedCategory === 'string')) return saved;
  } catch { /* La bozza resta in memoria se il browser blocca lo storage. */ }
  return newDraft();
}

export function storeDraft(user: string, draft: Draft) {
  try {
    localStorage.setItem(key(user), JSON.stringify(draft));
    return true;
  } catch { return false; }
}

export function clearDraft(user: string, id: string) {
  try {
    if (JSON.parse(localStorage.getItem(key(user)) || 'null')?.id === id) {
      localStorage.removeItem(key(user));
    }
  } catch { /* Un eventuale nuovo invio riusa lo stesso ID. */ }
}

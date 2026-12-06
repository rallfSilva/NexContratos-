/** Formato do GET /v1/governance/dashboard (espelha o pacote de banco, que a web não importa). */
export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface GovernanceDashboard {
  documents:
    | {
        total: number;
        byCategory: CountItem[];
        bySource: CountItem[];
        byReview: CountItem[];
        byValidity: CountItem[];
      }
    | { unavailable: string }
    | null;
  workflows:
    | {
        tasksByStatus: CountItem[];
        instancesByStage: CountItem[];
        averageDays: { flow: string; finished: number; days: number | null }[];
        stalled: {
          id: string;
          number: string;
          title: string;
          stage: string | null;
          idleDays: number;
        }[];
        pendingByUnit: CountItem[];
      }
    | { unavailable: string }
    | null;
  reports: {
    byMonth: { month: string; count: number }[];
    byKind: CountItem[];
    scope: 'mine' | 'all';
  };
}

export const rowsOf = (items: CountItem[]) =>
  items.map((i) => ({ label: i.label, total: i.count }));

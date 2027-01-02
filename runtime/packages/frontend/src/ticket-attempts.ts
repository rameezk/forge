import type { Store, TicketAttempt, TicketTitle } from '@forge/shared';

export interface TicketAttempts {
  ticket: { repository: string; number: number };
  attempts: TicketAttempt[];
  ticketTitle: TicketTitle | null;
}

export const readTicketAttempts = (store: Store, repository: string, number: string, now: Date): TicketAttempts | undefined => {
  const ticket = { repository, number: Number(number) };
  if (!/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(ticket.number)) return undefined;
  const attempts = store.workloads.listAttempts(ticket, now.toISOString());
  const newest = attempts[0];
  return { ticket, attempts, ticketTitle: newest === undefined ? null : store.workloads.ticketTitleOfRun(newest.run.id) };
};

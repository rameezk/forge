import { QUEUE_PATH, ticketPath, type FrontierView, type ManagedRepositoriesView, type QueueView, type RepositoryFrontierView, type RepositoryView, type RunningView, type TicketView } from '@forge/shared';
import type { Box } from './box.ts';

export interface FakeBoxState {
  tickets?: TicketView[];
  running?: RunningView;
  managed?: ManagedRepositoriesView;
  frontier?: RepositoryFrontierView[];
  repositories?: RepositoryView[];
  queue?: QueueView;
}

export class FakeBox implements Box {
  readonly #tickets: TicketView[];
  readonly #running: RunningView;
  readonly #managed: ManagedRepositoriesView;
  readonly #frontier: RepositoryFrontierView[];
  readonly #repositories: RepositoryView[];
  readonly #queue: QueueView;
  #failure: string | null = null;

  constructor({ tickets = [], running = { dispatches: [], revisions: [], conflictResolutions: [] }, managed = [], frontier = [], repositories = [], queue = { dashboard: QUEUE_PATH, newWorkHeld: null, running: [], entries: [], reviewLimitAfter: null, held: [], blockers: [] } }: FakeBoxState = {}) {
    this.#tickets = tickets;
    this.#running = running;
    this.#managed = managed;
    this.#frontier = frontier;
    this.#repositories = repositories;
    this.#queue = queue;
  }

  fail(message: string): void {
    this.#failure = message;
  }

  async ticket(repository: string, number: number): Promise<TicketView> {
    this.#check();
    return (
      this.#tickets.find((ticket) => ticket.repository === repository && ticket.number === number) ?? {
        repository,
        number,
        url: null,
        dashboard: ticketPath(repository, number),
        outcome: null,
        failureReason: null,
        failureDetail: null,
        pullRequest: null,
        diagnosis: null,
        attempts: [],
      }
    );
  }

  async running(): Promise<RunningView> {
    this.#check();
    return this.#running;
  }

  async managedRepositories(): Promise<ManagedRepositoriesView> {
    this.#check();
    return this.#managed;
  }

  async frontier(): Promise<FrontierView> {
    this.#check();
    return { repositories: this.#frontier };
  }

  async queue(): Promise<QueueView> {
    this.#check();
    return this.#queue;
  }

  async repository(name: string): Promise<RepositoryView> {
    this.#check();
    const repository = this.#repositories.find((known) => known.repository === name);
    if (repository === undefined) throw new Error(`the forge box answered 404 for repository ${name}`);
    return repository;
  }

  link(path: string): string {
    return `http://box.test${path}`;
  }

  #check(): void {
    if (this.#failure !== null) throw new Error(this.#failure);
  }
}

import { IssueChanges } from '../../backend/types';
import { MemoryBackend } from './memoryBackend';

/**
 * A backend that counts the `bd` calls a caller makes, as the real BdBackend would spawn them (bw-kmvu): one per
 * top-level write method, where `update` is ONE call however many labels and keys it carries. The parts an `update`
 * applies internally (the fake does them through its own primitives) are not counted again.
 */
export class BdWriteCounter extends MemoryBackend {
  /** One entry per bd process a write would have spawned, in order, named as bd names the verb: `update`, `label`, `close`. */
  readonly bdCalls: string[] = [];
  private inUpdate = false;

  get updates(): number {
    return this.bdCalls.filter((c) => c === 'update').length;
  }

  private count(verb: string): void {
    if (!this.inUpdate) {
      this.bdCalls.push(verb);
    }
  }

  private async within<T>(verb: string, run: () => Promise<T>): Promise<T> {
    this.count(verb);
    const was = this.inUpdate;
    this.inUpdate = true;
    try {
      return await run();
    } finally {
      this.inUpdate = was;
    }
  }

  async update(id: string, changes: IssueChanges): Promise<void> {
    await this.within('update', () => super.update(id, changes));
  }
  /** `bd update --add-label --remove-label`: one call. */
  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    await this.within('update', () => super.relabel(id, add, remove));
  }
  async addLabel(id: string, label: string): Promise<void> {
    this.count('label');
    await super.addLabel(id, label);
  }
  async removeLabel(id: string, label: string): Promise<void> {
    this.count('label');
    await super.removeLabel(id, label);
  }
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    this.count('update');
    await super.setMetadata(id, key, value);
  }
  async unsetMetadata(id: string, key: string): Promise<void> {
    this.count('update');
    await super.unsetMetadata(id, key);
  }
  async setStatus(id: string, status: string): Promise<void> {
    this.count('update');
    await super.setStatus(id, status);
  }
  async close(id: string, reason: string): Promise<void> {
    this.count('close');
    await super.close(id, reason);
  }
}

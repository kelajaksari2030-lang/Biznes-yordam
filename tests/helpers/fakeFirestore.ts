/**
 * Minimal in-memory Firestore fake for security tests.
 * Supports collection/doc get/set/update, simple where filters and
 * optimistic transactions that retry on conflicting reads/writes.
 * It is test-only and never connects to production Firestore.
 */

export type DocData = Record<string, any>;

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return structuredClone(value);
}

function docPath(collectionName: string, id: string): string {
  return `${collectionName}/${id}`;
}

class FakeDocSnapshot {
  constructor(
    public readonly id: string,
    private readonly value: DocData | undefined
  ) {}

  get exists(): boolean {
    return this.value !== undefined;
  }

  data(): DocData | undefined {
    return this.value === undefined ? undefined : clone(this.value);
  }
}

class FakeQuerySnapshot {
  constructor(public readonly docs: FakeDocSnapshot[]) {}

  get empty(): boolean {
    return this.docs.length === 0;
  }
}

class FakeDocRef {
  constructor(
    private readonly db: FakeFirestore,
    public readonly path: string
  ) {}

  get id(): string {
    return this.path.split('/').pop() || '';
  }

  async get(): Promise<FakeDocSnapshot> {
    return this.db.snapshot(this.path);
  }

  async set(data: DocData, options?: { merge?: boolean }): Promise<void> {
    this.db.writeSet(this.path, data, Boolean(options?.merge));
  }

  async update(data: DocData): Promise<void> {
    this.db.writeUpdate(this.path, data);
  }

  async delete(): Promise<void> {
    this.db.removePath(this.path);
  }

  collection(name: string): FakeCollection {
    return new FakeCollection(this.db, `${this.path}/${name}`);
  }
}

class FakeQuery {
  constructor(
    private readonly db: FakeFirestore,
    private readonly collectionName: string,
    private readonly filters: Array<{ field: string; value: any }> = [],
    private readonly limitCount?: number
  ) {}

  where(field: string, _op: string, value: any): FakeQuery {
    return new FakeQuery(
      this.db,
      this.collectionName,
      [...this.filters, { field, value }],
      this.limitCount
    );
  }

  limit(count: number): FakeQuery {
    return new FakeQuery(this.db, this.collectionName, this.filters, count);
  }

  async get(): Promise<FakeQuerySnapshot> {
    const snaps = this.db
      .directDocuments(this.collectionName)
      .filter((snap) => {
        const data = snap.data() || {};
        return this.filters.every((f) => data[f.field] === f.value);
      })
      .slice(0, this.limitCount ?? Number.MAX_SAFE_INTEGER);
    return new FakeQuerySnapshot(snaps);
  }
}

class FakeCollection extends FakeQuery {
  constructor(
    private readonly dbRef: FakeFirestore,
    private readonly name: string
  ) {
    super(dbRef, name);
  }

  doc(id: string): FakeDocRef {
    return new FakeDocRef(this.dbRef, docPath(this.name, id));
  }
}

export class FakeTransaction {
  private readonly writes: Array<() => void> = [];
  readonly readPaths = new Set<string>();
  readonly writtenPaths = new Set<string>();

  constructor(private readonly db: FakeFirestore) {}

  async get(ref: FakeDocRef | FakeQuery): Promise<any> {
    if (ref instanceof FakeDocRef) {
      this.readPaths.add(ref.path);
      return this.db.snapshot(ref.path);
    }
    return ref.get();
  }

  set(ref: FakeDocRef, data: DocData, options?: { merge?: boolean }): void {
    this.writtenPaths.add(ref.path);
    this.writes.push(() => this.db.writeSet(ref.path, data, Boolean(options?.merge)));
  }

  update(ref: FakeDocRef, data: DocData): void {
    this.writtenPaths.add(ref.path);
    this.writes.push(() => this.db.writeUpdate(ref.path, data));
  }

  delete(ref: FakeDocRef): void {
    this.writtenPaths.add(ref.path);
    this.writes.push(() => this.db.removePath(ref.path));
  }

  commit(): void {
    for (const write of this.writes) write();
  }
}

export class FakeFirestore {
  private readonly store = new Map<string, DocData>();
  private readonly versions = new Map<string, number>();

  seed(path: string, data: DocData): void {
    this.store.set(path, clone(data));
    this.versions.set(path, (this.versions.get(path) || 0) + 1);
  }

  read(path: string): DocData | undefined {
    const value = this.store.get(path);
    return value === undefined ? undefined : clone(value);
  }

  snapshot(path: string): FakeDocSnapshot {
    return new FakeDocSnapshot(path.split('/').pop() || '', this.read(path));
  }

  directDocuments(collectionName: string): FakeDocSnapshot[] {
    const prefix = `${collectionName}/`;
    const result: FakeDocSnapshot[] = [];
    for (const path of this.store.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/')) continue;
      result.push(this.snapshot(path));
    }
    return result;
  }

  writeSet(path: string, data: DocData, merge: boolean): void {
    const existing = this.store.get(path);
    const next = merge && existing ? { ...existing, ...clone(data) } : clone(data);
    this.store.set(path, next);
    this.versions.set(path, (this.versions.get(path) || 0) + 1);
  }

  writeUpdate(path: string, data: DocData): void {
    const existing = this.store.get(path);
    if (!existing) throw new Error(`NOT_FOUND: ${path}`);
    this.store.set(path, { ...existing, ...clone(data) });
    this.versions.set(path, (this.versions.get(path) || 0) + 1);
  }

  removePath(path: string): void {
    this.store.delete(path);
    this.versions.set(path, (this.versions.get(path) || 0) + 1);
  }

  collection(name: string): FakeCollection {
    return new FakeCollection(this, name);
  }

  doc(path: string): FakeDocRef {
    return new FakeDocRef(this, path);
  }

  async runTransaction<T>(fn: (tx: FakeTransaction) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const startVersions = new Map(this.versions);
      const tx = new FakeTransaction(this);
      const result = await fn(tx);

      const touched = new Set([...tx.readPaths, ...tx.writtenPaths]);
      let conflict = false;
      for (const path of touched) {
        if ((this.versions.get(path) || 0) !== (startVersions.get(path) || 0)) {
          conflict = true;
          break;
        }
      }

      if (!conflict) {
        tx.commit();
        return result;
      }

      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error('FAKE_FIRESTORE_TRANSACTION_RETRIES_EXHAUSTED');
  }

  installOn(adminDb: any): void {
    adminDb.collection = (name: string) => this.collection(name);
    adminDb.doc = (path: string) => this.doc(path);
    adminDb.runTransaction = (fn: (tx: FakeTransaction) => Promise<any>) => this.runTransaction(fn);
  }
}

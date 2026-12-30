// Where oidc-provider keeps its sessions, codes and tokens, and looks up apps.
import { errors, type Adapter, type AdapterConstructor, type AdapterPayload } from "oidc-provider";
import { now, type Entry, type Family } from "./family.ts";

// The session carries the mark of the password that opened it, in the standard field for how someone signed in.
export const passwordUnchanged = (family: Family, session: { accountId?: string; amr?: string[] }) => {
  const mark = session.accountId && family.passwordMark(session.accountId);
  return !!mark && session.amr?.[0] === mark;
};

export const storeFor = (family: Family): AdapterConstructor =>
  class Store implements Adapter {
    private readonly kind: string;

    constructor(kind: string) {
      this.kind = kind;
    }

    async upsert(id: string, payload: AdapterPayload, seconds: number) {
      family.saveRecord(this.kind, id, payload, seconds);
    }

    async find(id: string) {
      return this.kind === "Client" ? this.client(id) : this.read(family.record(this.kind, id));
    }

    async findByUid(uid: string) {
      return this.read(family.recordWithUid(this.kind, uid));
    }

    async findByUserCode() {
      return undefined;
    }

    async consume(id: string) {
      if (!family.useRecord(this.kind, id)) throw new errors.InvalidGrant("already used");
    }

    async destroy(id: string) {
      family.deleteRecord(this.kind, id);
    }

    // Nothing to do. The library also destroys the grant itself, and codes and tokens are worthless without it.
    async revokeByGrantId() {}

    private client(id: string): AdapterPayload | undefined {
      const app = family.app(id);
      return app && {
        client_id: app.id,
        client_name: app.name,
        client_secret: app.secret,
        redirect_uris: [app.callback],
        response_types: ["code"],
        grant_types: ["authorization_code"],
      };
    }

    private read(entry: Entry | undefined): AdapterPayload | undefined {
      if (!entry) return undefined;
      const payload: AdapterPayload = JSON.parse(entry.payload);
      if (entry.consumed) payload.consumed = entry.consumed;
      // A session from before a password change is no session. Codes and tokens end with their session.
      if (this.kind === "Session" && payload.accountId && !passwordUnchanged(family, payload)) return undefined;
      // Made while the clock was ahead. It would last as much longer as the clock was wrong.
      if (this.kind === "Session" && payload.loginTs && payload.loginTs > now()) return undefined;
      return payload;
    }
  };

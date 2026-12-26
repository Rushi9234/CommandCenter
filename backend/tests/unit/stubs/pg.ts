const forbidden = async () => {
  throw new Error('DB ACCESS FORBIDDEN IN UNIT TESTS');
};
export const types = { setTypeParser: () => undefined, builtins: {} };
export class Pool {
  constructor(_config?: any) {}
  on() { return this; }
  query = forbidden;
  connect = forbidden;
  async end() {}
}
export class Client {
  constructor(_config?: any) {}
  connect = forbidden;
  query = forbidden;
  async end() {}
}
export type PoolClient = any;

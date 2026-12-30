// Use a single database transaction for each API action, including schedule
// expansion and the notification outbox. The caller owns commit and rollback.
export function postgresStore(execute) {
  const query = (text, args) => {
    let index = 0;
    const sql = text.replaceAll('?', () => '$' + ++index);
    if (index !== args.length) throw new Error('Unexpected SQL argument count');
    return execute(sql, args);
  };
  return {
    all: (sql, ...args) => query(sql, args),
    one: async (sql, ...args) => (await query(sql, args))[0],
    async run(sql, ...args) {
      // Only these INSERTs need generated IDs. Always bind input as parameters.
      const returning = /^INSERT INTO (users|announcements|weekly_series|shifts|messages)\b/i.test(sql);
      const rows = await query(returning ? sql + ' RETURNING id' : sql, args);
      return { changes: rows.count, lastInsertRowid: returning ? rows[0].id : undefined };
    },
    transaction: (fn) => fn(),
  };
}

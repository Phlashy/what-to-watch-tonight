const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// Client code with no imports, loaded straight from its source text (see movie-night.test.js).
describe('voting on the Options page', () => {
  let votes;
  before(async () => {
    const src = fs.readFileSync(path.join(__dirname, '../client/src/lib/votes.js'), 'utf8');
    votes = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  });

  const option = (id, approvals = [], vetoes = []) => ({ id, approvals, vetoes });
  const order = (candidates) => candidates.map((c) => c.id);

  it('puts the most-liked first and vetoed last, keeping ties in order', () => {
    const board = [
      option(1, ['Gordon', 'Nupur', 'Davin'], ['Arianne']),
      option(2),
      option(3, ['Gordon']),
      option(4, ['Gordon', 'Nupur']),
      option(5, ['Davin']),
    ];
    assert.deepEqual(order(votes.rankByVotes(board)), [4, 3, 5, 2, 1]);
  });

  it('holds a remembered order, with new options at the end', () => {
    const board = [option(1), option(2), option(3), option(4)];
    assert.deepEqual(order(votes.inOrder(board, [3, 1])), [3, 1, 2, 4]);
  });

  it('gives and clears an approval without touching anyone else', () => {
    let board = [option(1, ['Gordon']), option(2, ['Davin'])];
    board = votes.applyVote(board, 1, 'Davin', 'approve');
    assert.deepEqual(board, [option(1, ['Gordon', 'Davin']), option(2, ['Davin'])]);
    board = votes.applyVote(board, 1, 'Davin', null);
    assert.deepEqual(board, [option(1, ['Gordon']), option(2, ['Davin'])]);
  });

  it('a veto replaces an approval and leaves any option it was on before', () => {
    let board = [option(1, [], ['Davin', 'Nupur']), option(2, ['Davin'])];
    board = votes.applyVote(board, 2, 'Davin', 'veto');
    assert.deepEqual(board, [option(1, [], ['Nupur']), option(2, [], ['Davin'])]);
    assert.equal(votes.voteOf(board[1], 'Davin'), 'veto');
    assert.equal(votes.vetoedBy(board, 'Davin').id, 2);
  });
});

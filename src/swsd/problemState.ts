const states = new Map(['Open', 'On_Hold', 'Known_Issue', 'Closed']
  .map(state => [problemStateKey(state), state]));

export function problemStateKey(state: string): string {
  return state.trim().toLowerCase().replace(/[_\s]+/g, '_');
}

export function problemStateForWrite(state: string): string {
  return states.get(problemStateKey(state)) ?? state;
}

import {
  defaults, gesture, readSnapshot, storageKey, viewFor, writeSnapshot,
} from '../../components/weaver-genesis/model';

describe('Genesis input', () => {
  test.each([
    [1, 2, 100, false, 'Tap'],
    [0, 0, 499, false, 'Tap'],
    [0, 0, 500, false, 'Hold'],
    [-40, 0, 800, true, 'Next'],
    [42, 6, 100, true, 'Previous'],
    [0, 60, 650, true, null],
    [50, 67, 650, true, null],
    [0, 0, 600, true, null],
    [22, 2, 250, false, null],
  ] as const)('movement %i, %i after %ims', (x, y, ms, moved, expected) => {
    expect(gesture(x, y, ms, moved)).toBe(expected);
  });

  it('accepts only known view fragments', () => {
    expect(viewFor('#studio')).toBe('Studio');
    expect(viewFor('#workspace')).toBe('Workspace');
    expect(viewFor('#profile')).toBe('Profile');
    expect(viewFor('#constructor')).toBe('Discover');
  });
});

describe('Genesis browser storage', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const getItem = jest.fn();
  const setItem = jest.fn();
  const data = { settings: defaults, notes: [{ title: 'Note' as const, text: 'Idea', date: 1 }] };
  const key = storageKey('user-a', 'team-a');

  beforeEach(() => {
    getItem.mockReset();
    setItem.mockReset();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: { getItem, setItem } } });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  it('separates identities and organizations, including personal scope', () => {
    expect(new Set([key, storageKey('user-a'), storageKey('user-a', 'team-b'),
      storageKey('user-b', 'team-a')]).size).toBe(4);
    expect(() => storageKey('')).toThrow();
  });

  it('never writes on initial load and restores the scoped data', () => {
    getItem.mockReturnValueOnce(null);
    expect(readSnapshot(key)).toEqual({ data: { settings: defaults, notes: [] }, sessionOnly: false });
    expect(setItem).not.toHaveBeenCalled();
    expect(writeSnapshot(key, data)).toBe(true);
    expect(setItem).toHaveBeenCalledWith(key, JSON.stringify(data));
    getItem.mockReturnValueOnce(setItem.mock.calls[0][1]);
    expect(readSnapshot(key)).toEqual({ data, sessionOnly: false });
    expect(getItem).toHaveBeenCalledWith(key);
  });

  it.each([
    '{', JSON.stringify({ ...data, settings: { ...defaults, hue: 8 } }),
    JSON.stringify({ ...data, settings: { ...defaults, speed: -1 } }),
    JSON.stringify({ ...data, notes: [{ text: 'Invalid' }] }),
  ])('does not overwrite malformed saved data (%#)', raw => {
    getItem.mockReturnValueOnce(raw);
    expect(readSnapshot(key).sessionOnly).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('reports blocked storage and quota errors', () => {
    getItem.mockImplementation(() => { throw new Error('denied'); });
    setItem.mockImplementation(() => { throw new Error('quota'); });
    expect(readSnapshot(key).sessionOnly).toBe(true);
    expect(writeSnapshot(key, data)).toBe(false);
  });
});

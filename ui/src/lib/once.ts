export function onceByKey<K, V>(operation: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const started = new Map<K, Promise<V>>();
  return (key: K): Promise<V> => {
    let attempt = started.get(key);
    if (attempt === undefined) {
      attempt = operation(key);
      started.set(key, attempt);
    }
    return attempt;
  };
}

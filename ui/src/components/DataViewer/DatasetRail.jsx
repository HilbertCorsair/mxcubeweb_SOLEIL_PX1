import React, { useMemo } from 'react';

import { dataApi } from './api';
import { useAsync } from './state';
import styles from './DataViewer.module.css';

function ago(mtime) {
  const s = Date.now() / 1000 - mtime;
  if (s < 90) {
    return 'just now';
  }
  if (s < 3600) {
    return `${Math.round(s / 60)} min ago`;
  }
  if (s < 86_400) {
    return `${Math.round(s / 3600)} h ago`;
  }
  return new Date(mtime * 1000).toLocaleDateString();
}

/** Datasets of the session (or of ?root=), grouped by folder, newest first. */
export default function DatasetRail({ root, path, livePath, refresh, onOpen }) {
  const list = useAsync(() => dataApi.datasets(root || ''), [root, refresh]);

  const groups = useMemo(() => {
    const out = new Map();
    (list.data || []).forEach((d) => {
      const folder = d.dir.split('/').filter(Boolean).pop() || d.dir;
      out.set(folder, [...(out.get(folder) || []), d]);
    });
    return [...out.entries()];
  }, [list.data]);

  return (
    <nav className={styles.rail} aria-label="Datasets">
      <div className={styles.railHead}>
        <span>Datasets</span>
        {list.data && <span className={styles.count}>{list.data.length}</span>}
      </div>
      {list.loading && !list.data && (
        <div className={styles.skeletonList}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={styles.skeleton} />
          ))}
        </div>
      )}
      {list.error && (
        <p className={`${styles.railNote} ${styles.error}`}>
          {list.error.message}
        </p>
      )}
      {list.data && list.data.length === 0 && (
        <p className={styles.railNote}>No collected datasets yet.</p>
      )}
      {groups.map(([folder, items]) => (
        <section key={folder} className={styles.railGroup}>
          <h4>{folder}</h4>
          {items.map((d) => (
            <button
              key={d.path}
              type="button"
              className={`${styles.railItem} ${
                d.path === path ? styles.on : ''
              }`}
              onClick={() => onOpen(d.path)}
            >
              <span className={styles.railName}>{d.name}</span>
              <span className={styles.railMeta}>
                {ago(d.mtime)}
                {d.path === livePath && (
                  <span className={styles.badgeLive}>collecting</span>
                )}
              </span>
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}

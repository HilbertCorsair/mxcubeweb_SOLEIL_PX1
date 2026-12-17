import React, { useState } from 'react';
import { Button, Form } from 'react-bootstrap';

import { fetchProposals } from '../../api/proposals';
import AddProposalDialog from './AddProposalDialog';
import styles from './ProposalRegistry.module.css';

const MAX_SHOWN = 10;

/**
 * Staff only: the proposals allowed to log in (each for 24 h from its date and
 * time), the latest first, and a button to add one.
 */
function ProposalRegistry() {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [proposals, setProposals] = useState([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const answer = await fetchProposals();
      setProposals(answer.proposals);
      setError('');
    } catch (error_) {
      setError(error_.message || 'The proposals cannot be read');
    }
  }

  function handleToggle() {
    if (!open) {
      load();
    }
    setOpen(!open);
  }

  function handleAdded() {
    setAdding(false);
    setFilter('');
    setOpen(true);
    load();
  }

  // Every word typed is looked for in the number, the date and the time
  const words = filter.split(/\s+/u).filter(Boolean);
  const found = proposals.filter((p) =>
    words.every((word) =>
      [p.proposal_number, p.date, p.time].some((value) => value.includes(word)),
    ),
  );
  const shown = found.slice(0, MAX_SHOWN);

  return (
    <div className={styles.registry}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          onClick={handleToggle}
        >
          Proposal Registry
          <i className={`fas ${open ? 'fa-caret-up' : 'fa-caret-down'} ms-1`} />
        </button>
        <Button
          size="sm"
          variant="success"
          className={styles.addBtn}
          title="Add a proposal"
          aria-label="Add a proposal"
          onClick={() => setAdding(true)}
        >
          <i className="fas fa-plus" />
        </Button>
      </div>

      {open && (
        <div className={styles.body}>
          <Form.Control
            size="sm"
            type="search"
            placeholder="Number or date"
            aria-label="Filter by proposal number or date"
            value={filter}
            onChange={(evt) => setFilter(evt.target.value)}
          />
          {error && <p className={styles.error}>{error}</p>}
          <ul className={styles.list}>
            {shown.map((p) => (
              <li
                key={`${p.proposal_number} ${p.date} ${p.time}`}
                className={styles.item}
                data-status={p.status}
              >
                <span className={styles.number}>{p.proposal_number}</span>
                <span className={styles.status}>{p.status}</span>
                <span className={styles.date}>
                  {p.date} {p.time}
                </span>
              </li>
            ))}
          </ul>
          {!error && found.length === 0 && (
            <p className={styles.note}>No proposal found</p>
          )}
          {found.length > MAX_SHOWN && (
            <p className={styles.note}>
              {MAX_SHOWN} of {found.length}
            </p>
          )}
        </div>
      )}

      {adding && (
        <AddProposalDialog
          onAdded={handleAdded}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

export default ProposalRegistry;

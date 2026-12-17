import React, { useState } from 'react';
import { Alert, Button, Form, Modal } from 'react-bootstrap';
import { useForm } from 'react-hook-form';

import { sendAddProposal } from '../../api/proposals';
import styles from './ProposalRegistry.module.css';

function isDate(value) {
  const [day, month, year] = value.trim().split('/').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getDate() === day && date.getMonth() === month - 1;
}

const FIELDS = [
  {
    name: 'number',
    label: 'Proposal number',
    placeholder: '20100025',
    rules: {
      required: 'The proposal number is required',
      pattern: { value: /^\s*\d{8}\s*$/u, message: '8 digits' },
    },
  },
  {
    name: 'date',
    label: 'Date',
    placeholder: 'DD/MM/YYYY',
    rules: {
      required: 'The date is required',
      pattern: {
        value: /^\s*\d{2}\/\d{2}\/\d{4}\s*$/u,
        message: 'DD/MM/YYYY, for example 19/03/2027',
      },
      validate: (value) => isDate(value) || 'This date does not exist',
    },
  },
  {
    name: 'time',
    label: 'Time',
    placeholder: 'HH:MM',
    rules: {
      required: 'The time is required',
      pattern: {
        value: /^\s*(?:[01]\d|2[0-3]):[0-5]\d\s*$/u,
        message: 'HH:MM, for example 09:00',
      },
    },
  },
];

function AddProposalDialog(props) {
  const { onAdded, onClose } = props;
  const [error, setError] = useState('');

  const {
    register,
    handleSubmit: makeOnSubmit,
    formState: { errors, isSubmitting, isValid },
  } = useForm({
    mode: 'onTouched',
    defaultValues: { number: '', date: '', time: '' },
  });

  async function handleSubmit({ number, date, time }) {
    setError('');
    try {
      await sendAddProposal(number.trim(), date.trim(), time.trim());
    } catch (error_) {
      setError(error_.message || 'The proposal was not added');
      return;
    }
    onAdded();
  }

  // Escape closes this window only: the sample view also listens to it, to
  // abort a centring
  function handleKeyDown(evt) {
    evt.stopPropagation();
    if (evt.key === 'Escape') {
      onClose();
    }
  }

  return (
    <Modal
      show
      centered
      size="sm"
      contentClassName={styles.glass}
      onHide={onClose}
      onKeyDown={handleKeyDown}
      data-default-styles
    >
      <Form noValidate onSubmit={makeOnSubmit(handleSubmit)}>
        <Modal.Header closeButton>
          <Modal.Title as="h5">Add a proposal</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {FIELDS.map(({ name, label, placeholder, rules }, index) => (
            <Form.Group key={name} className="mb-3" controlId={`add-${name}`}>
              <Form.Label>{label}</Form.Label>
              <Form.Control
                type="text"
                autoComplete="off"
                autoFocus={index === 0} // eslint-disable-line jsx-a11y/no-autofocus
                placeholder={placeholder}
                isInvalid={!!errors[name]}
                {...register(name, rules)}
              />
              <Form.Control.Feedback type="invalid">
                {errors[name]?.message}
              </Form.Control.Feedback>
            </Form.Group>
          ))}
          <small>Users can log in for 24 h from this date and time.</small>
          {error && (
            <Alert className="mt-3 mb-0" variant="danger">
              {error}
            </Alert>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button
            type="submit"
            variant="success"
            disabled={!isValid || isSubmitting}
          >
            Add
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

export default AddProposalDialog;

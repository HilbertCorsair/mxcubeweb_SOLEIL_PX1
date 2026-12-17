import api from './api';

const endpoint = api.url('/proposals');

export function fetchProposals() {
  return endpoint.get('/').safeJson();
}

export function sendAddProposal(proposal_number, date, time) {
  return endpoint.post({ proposal_number, date, time }, '/').res();
}

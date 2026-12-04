/* global cy, it, describe, beforeEach */

describe('data viewer tab', () => {
  beforeEach(() => {
    cy.loginWithControl();
  });

  it('opens from the navigation bar', () => {
    // the demo beamline has a data_viewer, so the tab is offered
    cy.findByRole('link', { name: 'Data vis.' }).click();
    cy.location('pathname').should('equal', '/data');
    cy.findByText('Datasets').should('be.visible');
    cy.findByText('Choose a dataset').should('be.visible');
  });

  it('reports a dataset that cannot be opened', () => {
    cy.visit('/data?path=/tmp/nothing_master.h5');
    cy.findByText('Cannot open this dataset').should('be.visible');
  });
});

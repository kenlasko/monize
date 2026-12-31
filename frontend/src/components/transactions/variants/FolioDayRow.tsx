'use client';

import React from 'react';
import { registerActionsPin, registerColumnClass, type RegisterColumnId } from '../register-columns';
import { folioDrawnColumns, type FolioColumnsInput } from './folio-columns';

export interface FolioDayRowProps extends FolioColumnsInput {
  /** The day's label, drawn in the Payee column's cell. */
  label: React.ReactNode;
  selectionMode: boolean | undefined;
  /** The columns the rows are filtered by, kept on screen below their tier. */
  filteredColumns?: ReadonlySet<RegisterColumnId>;
}

/**
 * A Folio register's date row in the tier table. One cell per column the rows
 * draw (`folioDrawnColumns`), so the rules beside Payment, Deposit and Balance
 * run through the date rows unbroken; a single full-width cell cut them at
 * every day (#2948). The label sits in the Payee cell, the one column always
 * on screen, and may run into the empty cells after it.
 */
export function FolioDayRow({ label, selectionMode, filteredColumns, ...columns }: FolioDayRowProps) {
  const cell = (id: RegisterColumnId) => {
    switch (id) {
      case 'payee':
        return (
          <th key={id} scope="colgroup" className="ui-register-group ui-register-payee">
            <span>{label}</span>
          </th>
        );
      case 'amount':
        return (
          <React.Fragment key={id}>
            <td className="ui-register-group-cell ui-register-money" />
            <td className="ui-register-group-cell ui-register-money" />
          </React.Fragment>
        );
      case 'balance':
        return <td key={id} className="ui-register-group-cell ui-register-money ui-register-balance" />;
      case 'actions':
        // Pinned like the rows' own Actions cell, so a scrolled register
        // keeps the date row's band under it.
        return <td key={id} className={`ui-register-group-cell ${registerColumnClass(id)} ${registerActionsPin(filteredColumns)}`} />;
      default:
        return <td key={id} className={`ui-register-group-cell ${registerColumnClass(id, filteredColumns)}`} />;
    }
  };

  return (
    <tr className="ui-register-group-row">
      {selectionMode && <td className="ui-register-group-cell" />}
      {folioDrawnColumns(columns).map(cell)}
    </tr>
  );
}

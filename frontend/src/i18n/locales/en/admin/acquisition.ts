export default {
  acquisition: {
    title: 'Acquisition',
    description: 'Landing visits, email registrations and completed balance recharges by first-visit date.',
    startDate: 'Start date', endDate: 'End date', apply: 'Apply', timezone: 'Browser timezone',
    source: 'Source', landing: 'First landing page', visits: 'Visit records', registerClicks: 'Register-click records',
    registrations: 'Registered accounts', payingUsers: 'Paying users', completedOrders: 'Completed orders', creditedBalance: 'Credited balance USD',
    registrationRate: 'Registration conversion', payingRate: 'Recharge conversion',
    registrationFormula: 'Visit records with registrations / visit records', payingFormula: 'Visit records with completed recharges / visit records',
    breakdown: 'Source and landing-page breakdown', empty: 'No source records for this first-visit date range.',
    invalidRange: 'Choose a valid range with the start date on or before the end date.', loadError: 'Could not load acquisition statistics. Please retry.',
    unattributed: 'New registrations without valid attribution in the selected dates: {count}',
    unattributedNote: 'Unattributed accounts use registration dates and include historical unknown sources. They are a separate population and are excluded from the conversion denominators above.',
    cohortNote: 'Browser first-touch attribution lasts {days} days. Dates select the first-visit cohort; registrations and recharges show its cumulative outcomes up to now. Visit records are not unique visitors (UV). Multiple accounts from one visit still count as one converting visit for conversion rates.',
    amountNote: 'Credited balance includes applicable multipliers and bonuses. It is not the original recharge face value, on-chain receipts or net revenue. Only valid balance orders currently marked COMPLETED count; refunded orders that leave that status exit this report. This is not a refund-adjusted financial ledger.',
    coverageNote: 'Data accumulates from the launch of this feature. Google search keywords are unavailable. Only ordinary email registration is attributed. JavaScript, DNT and browser-storage restrictions can cause undercounting; existing signed-in accounts are not retroactively attributed.',
    sources: { google_organic: 'Google organic', other_search: 'Other search', referral: 'Referral', direct: 'Direct' }
  }
}
import { useState } from 'react'
import { PageHeader, useUI } from '../ui'
import { AgreementDetails, AgreementSearch, lastAgreement, rememberAgreement } from './AgreementDetails'

/** Agreement Listing (navigation): the search bar, then the selected agreement's full record — the shared Agreement
 *  Details panel (also on the Dashboard). Opens on the agreement passed in, or the one selected last anywhere. */
export default function AgreementListing() {
  const { params } = useUI()
  const [id, setId] = useState<number | null>(() => {
    const start = params?.agreement_id ?? lastAgreement()
    if (start) rememberAgreement(start)
    return start ?? null
  })
  return (
    <div className="flex flex-col h-full min-h-[560px]">
      <PageHeader title="Agreement Listing" subtitle="Search for an agreement to see its EMI schedule, receipts and full record." />
      <div className="mb-3 max-w-xl shrink-0"><AgreementSearch id="agl-search" value={id} onChange={setId} /></div>
      <AgreementDetails agreementId={id} onDeleted={() => setId(null)} className="flex-1 min-h-[420px]" />
    </div>
  )
}

"""Offline narrow174 routing controls; never a source or strategy acceptance."""
import copy
import json
from pathlib import Path
import unittest
from unittest.mock import patch
import licensed_doc_authority as a

BATCH='L005'

class ExactDocumentControls(unittest.TestCase):
    def inputs(self):return a.authorization_inputs('/repo',BATCH)
    def test_exact_current_scope_and_legacy_mappings(self):
        inputs=self.inputs();plan,reservation=a.validate_plan(inputs,BATCH)
        self.assertEqual(reservation['count'],1)
        self.assertEqual(reservation['priorLicensedConsumed'],7)
        self.assertEqual(plan['requests'][0]['provenance']['sourceRow'],227)
        scope=a.loads(inputs[a.BASE+'102_LICENSED_SOURCE_REPLACEMENT_REQUESTS.json'])
        ledger=a.loads(inputs[a.BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        _,_,facts=a.source_registry(inputs,ledger)
        legacy=a.loads(a.regular('/repo',a.BASE+'LICENSED_DOC_BATCHES/L004/PLAN.json'))
        for row in legacy['requests']:a.derived_scope(row,scope,facts)

    def test_single_field_drift_fails(self):
        original=self.inputs();key=a.batch_paths(BATCH)['PLAN']
        changes=[('id','OTHER-QQQ2004'),('method','POST'),('purpose','calendar'),
                 ('budgetTrack','other'),('maxBodyBytes',4096),
                 ('url','https://www.sec.gov/Archives/edgar/data/1067839/000120677404000023/other.txt')]
        proofs=[('symbol','QQQM'),('cik','0000884394'),('targetFact','QQQ_EARLY_SPLIT'),
                ('sourceRow',228),('sourceRow',227.0),('sourceRawSha256','0'*64),
                ('primaryDocument','d13920.txt'),('filingDate','2004-01-31'),('form','497'),
                ('accessionNumber','0001206774-04-000024'),('fieldLocations',{}),
                ('sourceRequestId','OTHER-SOURCE'),('linkKind','actual_literal_link'),
                ('sourceURL','https://data.sec.gov/submissions/CIK0000884394.json')]
        for nested, pairs in ((False,changes),(True,proofs)):
            for name,value in pairs:
                with self.subTest(nested=nested,name=name,value=value):
                    inputs=copy.deepcopy(original);plan=a.loads(inputs[key]);row=plan['requests'][0]
                    target=row['provenance'] if nested else row;target[name]=value
                    inputs[key]=json.dumps(plan).encode()
                    with self.assertRaises(ValueError):a.validate_plan(inputs,BATCH)

    def test_pinned_contract_and_inline_authority(self):
        original=a.regular
        def wrong(repo,relative):return b'bad-contract' if relative==a.QQQ2004_CONTRACT else original(repo,relative)
        with patch.object(a,'regular',side_effect=wrong):
            with self.assertRaisesRegex(ValueError,'QQQ2004 exact contract identity'):self.inputs()
        module=Path('/repo/backend/scripts/research/qqq-research/licensed_doc_authority.py').read_text().rstrip()
        launcher=Path('/repo/scripts/research-qqq-licensed-docs-sandbox.sh').read_text()
        start=launcher.index('"""Metadata-only authority')
        end=launcher.index('\nrepo,job=map(Path,sys.argv[1:3]);',start)
        self.assertEqual(launcher[start:end].rstrip(),module)

    def test_duplicate_budget_and_four_slot_limit(self):
        original=self.inputs();key=a.BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'
        plan=a.loads(original[a.batch_paths(BATCH)['PLAN']]);row=plan['requests'][0]
        for duplicate in ('id','url'):
            inputs=copy.deepcopy(original);book=a.loads(inputs[key])
            book['documentRequestRegistry'].append({duplicate:row[duplicate],
                'id':row['id'] if duplicate=='id' else 'OTHER-DUPLICATE'})
            inputs[key]=json.dumps(book).encode()
            with self.assertRaises(ValueError):a.validate_plan(inputs,BATCH)
        inputs=copy.deepcopy(original);book=a.loads(inputs[key]);doc=book['discoveredOfficialGET']
        for n in range(2):doc['events'].append({'id':'SYNTHETIC-DERIVED-'+str(n),'budgetTrack':'licensed_document'})
        doc['consumed']+=2;doc['remaining']-=2
        doc['licensedReplacement']['consumed']+=2;doc['licensedReplacement']['remaining']-=2
        inputs[key]=json.dumps(book).encode()
        with self.assertRaisesRegex(ValueError,'derived four-slot budget'):a.validate_plan(inputs,BATCH)
        inputs=copy.deepcopy(original);book=a.loads(inputs[key]);book['discoveredOfficialGET']['licensedReplacement']['remaining']=0
        inputs[key]=json.dumps(book).encode()
        with self.assertRaises(ValueError):a.validate_plan(inputs,BATCH)

if __name__=='__main__':unittest.main()

// Pure publication authorization guard; no I/O and no application imports.
export function requireActivePublication(stage,plan,auth,planSHA256,mode){
 if(!['deploy','rollback'].includes(mode)||stage.stage!=='QQQ-LAYOUT-REPAIR-646'||stage.stage!==plan.stage||stage.owner!=='Codex/root'||stage.C0!==1||stage.halted429||stage.state!=='PUBLICATION_ACTIVE'||stage.publicationState!=='AUTHORIZED'||stage.activePublicationManifestSHA256!==planSHA256||stage.activePublicationPlan!=='650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json')throw Error('PUBLICATION_NOT_CURRENT');
 if(auth.verdict!=='HUMAN_AUTHORIZES_FRONTEND_LAYOUT_RESTYLE'||auth.explicitHumanApproval!==true||auth.planSHA256!==planSHA256)throw Error('NEW_EXPLICIT_AUTHORIZATION_REQUIRED');
 return true;
}

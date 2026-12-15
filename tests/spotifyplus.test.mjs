import test from 'node:test';
import assert from 'node:assert/strict';
import { LIB } from './fake.mjs';
const api = await import(LIB + 'spotifyplus.js');
const { t, BUILTIN, LANGS } = await import(LIB + 'i18n.js');
test('SpotifyPlus strings are translated with their substitution placeholders intact', async () => {
  const keys=Object.keys(BUILTIN.en).filter(k=>k.startsWith('sp_'));
  const placeholders=s=>Array.from(s.matchAll(/\{\w+\}/g),m=>m[0]).sort();
  for (const lang of LANGS) {
    const {default: labels}=await import(LIB + `lang/${lang}.js`);
    for (const key of keys) {
      assert.equal(typeof labels[key],'string',`${lang}:${key}`);
      assert.deepEqual(placeholders(labels[key]),placeholders(BUILTIN.en[key]),`${lang}:${key}`);
    }
    assert.notEqual(labels.sp_title,BUILTIN.en.sp_title,lang);
    assert.notEqual(labels.sp_settings_hint,BUILTIN.en.sp_settings_hint,lang);
  }
});
const sp = 'media_player.spotify_speakers', echoSp = 'media_player.spotify_echoes';
const context = (hass, mappings) => ({ hass, settings: { s: { spotifyPlusPlayers: mappings || Object.fromEntries(
  Object.entries(hass.entities).filter(([id,e]) => id !== sp && id !== echoSp && e.platform !== 'music_assistant')
    .map(([id,e]) => [id, {account: ['alexa_media','alexa_devices'].includes(e.platform) ? echoSp : sp}])
) } } });
function fixture() {
  const hass = { entities: {}, states: {} };
  for (const [id, platform, name, state] of [
    [sp,'spotifyplus','Spotify','idle'], [echoSp,'spotifyplus','Echo account','idle'], ['media_player.essen','sonos','Esszimmer','idle'],
    ['media_player.wohnen','sonos','Wohnzimmer','playing'], ['media_player.roam','sonos','Roam','unavailable'],
    ['media_player.essen_2','music_assistant','Esszimmer','idle'], ['media_player.echo','alexa_media','Echo','idle']
  ]) { hass.entities[id] = { platform }; hass.states[id] = { state, attributes: { friendly_name: name, device_class: 'speaker' } }; }
  return hass;
}
test('only native Sonos targets, offline retained as unavailable', () => {
  const hs = fixture();
  assert.equal(api.sonosPlayers(hs).length, 3);
  assert.equal(api.sonosPlayers(hs).find(p => p.name === 'Roam').available, false);
  assert.equal(api.spotifyPlayerFor(context(hs), 'media_player.essen_2'), 'media_player.essen');
  hs.states['media_player.wohnen'].attributes.friendly_name = 'Esszimmer';
  assert.equal(api.spotifyPlayerFor(context(hs), 'media_player.essen_2'), null);
  delete hs.states[sp];
  assert.equal(api.spotifyPlayerFor(context(hs), 'media_player.essen'), 'media_player.essen'); // mapping retained, UI fails closed
  assert.equal(api.spotifyPlayerFor(context(hs, {}), 'media_player.essen'), null);
});
test('album responses validated and non-album URIs rejected', () => {
  assert.deepEqual(api.albumPage({result:{items:[{uri:'spotify:album:abc'}, {uri:'javascript:bad'}],total:2,next:'next'}}),
    {items:[{uri:'spotify:album:abc'}],total:2,more:true});
  assert.throws(() => api.albumPage({result:{error:'bad'}}));
});
test('no mapping means no Spotify UI; Alexa speakers use integration and device class', () => {
  const hs=fixture();
  assert.equal(api.spotifySearch(context(hs, {}),'media_player.essen'),null);
  hs.entities['media_player.echo'].device_id='echo-device';
  hs.devices={'echo-device':{model:'Unlabelled'}};
  hs.states['media_player.echo'].attributes.friendly_name='Nursery';
  assert.ok(api.spotifyPlayers(hs).some(p=>p.id==='media_player.echo'));
  hs.states['media_player.echo'].attributes.device_class='tv';
  hs.states['media_player.echo'].attributes.friendly_name='Echo TV';
  assert.ok(!api.spotifyPlayers(hs).some(p=>p.id==='media_player.echo'));
});
test('group target must match the coordinator name and exact member count', () => {
  const hs=fixture(), lead='media_player.essen', member='media_player.wohnen';
  const mappings={[lead]:{account:sp},[member]:{account:sp}};
  for (const extra of [1,2]) {
    const group=[lead,member,...(extra===2?['media_player.roam']:[])];
    hs.states[lead].attributes.group_members=hs.states[member].attributes.group_members=group;
    const device={Name:`Esszimmer + ${extra}`,Id:'group',IsSonos:true};
    assert.equal(api.playbackTarget(hs,member,{Items:[device]},mappings).deviceId,'group');
    assert.throws(()=>api.playbackTarget(hs,member,{Items:[{...device,Name:`Esszimmer + ${extra+1}`}]},mappings));
    assert.throws(()=>api.playbackTarget(hs,member,{Items:[device,{...device,Id:'duplicate'}]},mappings));
  }
});
test('cross-account and hidden/missing Sonos coordinators fail closed', () => {
  const hs=fixture();
  hs.states['media_player.essen'].attributes.group_members=['media_player.wohnen','media_player.essen'];
  const devices={Items:[{Name:'Wohnzimmer',Id:'device',IsSonos:true}]};
  assert.throws(()=>api.playbackTarget(hs,'media_player.essen',devices,{
    'media_player.essen':{account:sp},'media_player.wohnen':{account:echoSp}
  }),/different SpotifyPlus account/);
  delete hs.entities['media_player.wohnen'];
  assert.throws(()=>api.playbackTarget(hs,'media_player.essen',devices),/coordinator/);
});
test('explicit target and existing group coordinator, never default device', () => {
  const hs = fixture();
  hs.states['media_player.essen'].attributes.group_members = ['media_player.wohnen','media_player.essen'];
  const devices = {result:{Items:[{Name:'Wohnzimmer',Id:'correct',IsSonos:true},{Name:'Wohnzimmer',Id:'echo',IsSonos:false}]}};
  assert.equal(api.playbackTarget(hs,'media_player.essen',devices).deviceId,'correct');
  assert.equal(api.playbackTarget(hs,'media_player.essen',devices).leadName,'Wohnzimmer');
  assert.throws(() => api.playbackTarget(hs,'media_player.roam',devices));
  assert.throws(() => api.playbackTarget(hs,'media_player.essen',{result:{Items:[]}}));
  devices.result.Items.push({Name:'Wohnzimmer',Id:'duplicate',IsSonos:true});
  assert.throws(() => api.playbackTarget(hs,'media_player.essen',devices));
});
test('Spotify request uses response API, unwraps response and times out', async () => {
  let request;
  const hs = {connection:{sendMessagePromise:async value => {request=value;return {response:{result:{items:[]}}};}}};
  assert.deepEqual(await api.spotifyRequest(hs,sp,'search_albums',{criteria:'Teufel'}),{result:{items:[]}});
  assert.equal(request.domain,'spotifyplus'); assert.equal(request.return_response,true);
  assert.equal(request.service_data.entity_id,sp);
  hs.connection.sendMessagePromise = () => new Promise(() => {});
  await assert.rejects(api.spotifyRequest(hs,sp,'search_albums',{},5),/did not respond/);
});
class Element {
  constructor(tag) { this.tag=tag;this.children=[];this.handlers={};this.value='';this.isConnected=true; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children=children; }
  setAttribute(name,value) { this[name]=value; }
  addEventListener(name,fn) { this.handlers[name]=fn; }
  fire(name) { return this.handlers[name]?.({preventDefault(){}}); }
}
function find(el,predicate) { if (predicate(el)) return el; for (const child of el.children || []) {const found=find(child,predicate);if(found)return found;} }
const tick = () => new Promise(resolve => setTimeout(resolve,0));
test('Echo search, discovery and playback all use separate account; missing account never falls back', async () => {
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  const hs=fixture(), requests=[], plays=[];
  hs.connection={sendMessagePromise:async request=>{
    requests.push(request);
    return {response:{result:request.service==='search_albums' ? {items:[{uri:'spotify:album:abc',name:'Test'}]} : {Items:[{Name:'Echo',Id:'echo-id',DeviceInfo:{BrandDisplayName:'Amazon'}}]}}};
  }};
  hs.callService=async (...args)=>plays.push(args);
  const box=api.spotifySearch(context(hs),'media_player.echo');
  find(box,e=>e.tag==='input').value='Test';find(box,e=>e.tag==='form').fire('submit');await tick();
  await find(box,e=>e.className==='hp-pl').fire('click');
  assert.equal(requests.length,2);
  for(const request of requests)assert.equal(request.service_data.entity_id,echoSp);
  assert.equal(plays[0][2].entity_id,echoSp);assert.equal(plays[0][2].device_id,'echo-id');
  assert.equal(api.spotifyMapping(context(hs),'media_player.essen').account,sp);
  delete hs.states[echoSp];
  const missing=api.spotifySearch(context(hs),'media_player.echo');
  assert.equal(find(missing,e=>e.type==='submit').disabled,true);
  assert.equal(find(missing,e=>e.role==='status').textContent,t('sp_account_missing'));
});
test('all categories route to correct search; artist/show drill-down never starts playback', async () => {
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  for (const [kind,config] of Object.entries(api.CATEGORIES)) {
    const hs=fixture(), requests=[], plays=[];
    hs.connection={sendMessagePromise:async request => {
      requests.push(request);
      let resultKind=kind;
      if(request.service==='get_artist_albums')resultKind='album';
      if(request.service==='get_show_episodes')resultKind='episode';
      if(request.service==='get_spotify_connect_devices')return {response:{result:{Items:[{Name:'Esszimmer',IsSonos:true,Id:'sonos-id'}]}}};
      return {response:{result:{items:[{uri:`spotify:${resultKind}:abc`,name:'Result',artists:[]}],next:null,total:1}}};
    }};
    hs.callService=async (...args)=>plays.push(args);
    const box=api.spotifySearch(context(hs),'media_player.essen');
    const categories=find(box,e=>e.className==='hp-spplus-categories');
    const categoryButton=find(categories,e=>e.textContent===t(config.label));categoryButton.fire('click');
    assert.equal(categoryButton['aria-pressed'],'true');assert.equal(requests.length,0);
    find(box,e=>e.tag==='input').value='Test';find(box,e=>e.tag==='form').fire('submit');await tick();
    assert.equal(requests[0].service,config.service);
    await find(box,e=>e.className==='hp-pl').fire('click');
    if(['artist','show'].includes(kind)) {
      assert.equal(plays.length,0);
      assert.equal(requests[1].service,kind==='artist'?'get_artist_albums':'get_show_episodes');
      assert.equal(requests[1].service_data[kind==='artist'?'artist_id':'show_id'],'abc');
      await find(box,e=>e.className==='hp-pl').fire('click');
    }
    assert.equal(plays.length,1);
    const type=['track','show'].includes(kind)?'player_media_play_tracks':'player_media_play_context';
    assert.equal(plays[0][1],type);assert.equal(plays[0][2].device_id,'sonos-id');
    if(['artist','show'].includes(kind)) {
      await find(box,e=>e.className==='hp-chip hp-spplus-back').fire('click');
      assert.equal(requests.at(-1).service,config.service);
    }
  }
});
test('media URIs cannot cross category boundaries or directly play artists', () => {
  for(const kind of [...Object.keys(api.CATEGORIES),'episode']) {
    assert.equal(api.mediaPage({items:[{uri:`spotify:${kind}:abc`},{uri:'javascript:bad'}]},kind).items.length,1);
  }
  assert.throws(()=>api.playbackAction({uri:'spotify:artist:abc'}));
  assert.throws(()=>api.playbackAction({uri:'spotify:show:abc'}));
  assert.throws(()=>api.mediaPage({items:[]},'invalid'));
});
test('pagination uses selected category and resets after category changes', async () => {
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  const hs=fixture(), requests=[];
  hs.connection={sendMessagePromise:async request=>{requests.push(request);return {response:{result:{items:[],next:'next'}}};}};
  const box=api.spotifySearch(context(hs),'media_player.essen');
  find(box,e=>e.tag==='input').value='Test';
  find(box,e=>e.tag==='form').fire('submit');await tick();
  await find(box,e=>e.className==='hp-chip hp-spplus-more').fire('click');
  assert.equal(requests[1].service_data.offset,10);
  find(find(box,e=>e.className==='hp-spplus-categories'),e=>e.textContent===t('songs')).fire('click');
  find(box,e=>e.tag==='form').fire('submit');await tick();
  assert.equal(requests[2].service,'search_tracks');assert.equal(requests[2].service_data.offset,0);
});
test('UI searches only on submit, plays only on album click with verified target', async () => {
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  const hs=fixture(), requests=[], plays=[];
  hs.connection={sendMessagePromise:async request => {
    requests.push(request);
    return {response:request.service==='search_albums' ? {result:{items:[{uri:'spotify:album:abc',name:'Test',artists:[{name:'Artist'}],image_url:'javascript:bad'}],total:1,next:null}} : {result:{Items:[{Name:'Esszimmer',IsSonos:true,Id:'sonos-id'}]}}};
  }};
  hs.callService=async (...args)=>plays.push(args);
  const box=api.spotifySearch(context(hs),'media_player.essen_2');
  assert.ok(box);assert.equal(requests.length,0);
  const input=find(box,e=>e.tag==='input'); input.value='Teufel';input.fire('input');
  assert.equal(requests.length,0);
  find(box,e=>e.tag==='form').fire('submit');await tick();
  assert.equal(requests.length,1);assert.equal(plays.length,0);
  assert.equal(requests[0].service_data.limit,10);
  assert.equal(find(box,e=>e.tag==='img'),undefined);
  const album=find(box,e=>e.className==='hp-pl');await album.fire('click');
  assert.equal(plays.length,1);
  assert.deepEqual(plays[0],['spotifyplus','player_media_play_context',{entity_id:sp,context_uri:'spotify:album:abc',device_id:'sonos-id'}]);
  assert.ok(api.spotifySearch(context(hs),'media_player.echo'));
});
test('Echo prefers the registered API ID over local reactivation, even with unknown brand', () => {
  const hs=fixture();
  const local={Name:'Echo',Id:'local-id',IsInDeviceList:false,IsActiveDevice:true,DeviceInfo:{BrandDisplayName:'Amazon'}};
  const apiPlayer={Name:'Echo',Id:'api-id',IsInDeviceList:true,IsActiveDevice:false,DeviceInfo:{BrandDisplayName:'unknown'}};
  for(const Items of [[local,apiPlayer],[apiPlayer,local]]) {
    assert.equal(api.playbackTarget(hs,'media_player.echo',{Items}).deviceId,'api-id');
  }
});
test('Echo refuses ambiguous registered players instead of falling back locally', () => {
  const hs=fixture();
  const Items=[
    {Name:'Echo',Id:'local',IsInDeviceList:false,DeviceInfo:{BrandDisplayName:'Amazon'}},
    {Name:'Echo',Id:'api-one',IsInDeviceList:true},
    {Name:'Echo',Id:'api-two',IsInDeviceList:true}
  ];
  assert.throws(()=>api.playbackTarget(hs,'media_player.echo',{Items}));
});
test('registered entry cannot redirect Echo to another brand, Chromecast or Sonos', () => {
  const hs=fixture();
  const local={Name:'Echo',Id:'local',DeviceInfo:{BrandDisplayName:'Amazon'}};
  const Items=[local,
    {Name:'Echo',Id:'cast',IsInDeviceList:true,IsChromeCast:true},
    {Name:'Echo',Id:'sonos',IsInDeviceList:true,IsSonos:true},
    {Name:'Echo',Id:'other',IsInDeviceList:true,DeviceInfo:{BrandDisplayName:'Other'}},
    {Name:'Different Echo',Id:'different',IsInDeviceList:true}];
  assert.equal(api.playbackTarget(hs,'media_player.echo',{Items}).deviceId,'local');
});
test('Echo local fallback requires Amazon brand, exact name and explicit ID; no Sonos grouping', () => {
  const hs=fixture();
  hs.states['media_player.echo'].attributes.group_members=['media_player.essen'];
  const devices={result:{Items:[{Name:'Echo',Id:'amazon-id',DeviceInfo:{BrandDisplayName:'Amazon'}},{Name:'Echo',Id:'wrong-sonos',IsSonos:true}]}};
  assert.equal(api.playbackTarget(hs,'media_player.echo',devices).deviceId,'amazon-id');
  assert.throws(()=>api.playbackTarget(hs,'media_player.echo',{result:{Items:[]}}),/cannot uniquely/);
  hs.entities['media_player.nursery_echo']={platform:'alexa_media'};
  hs.states['media_player.nursery_echo']={state:'idle',attributes:{friendly_name:'Nursery speaker',device_class:'speaker'}};
  assert.equal(api.playbackTarget(hs,'media_player.nursery_echo',{Items:[{Name:'Connect Nursery',Id:'nursery-id',DeviceInfo:{BrandDisplayName:'Amazon'}}]}, {'media_player.nursery_echo':{device:'Connect Nursery'}}).deviceId,'nursery-id');
});
test('offline fixed speaker fails instead of moving playback elsewhere', () => {
  const hs=fixture();assert.throws(()=>api.playbackTarget(hs,'media_player.roam',{Items:[{Name:'Esszimmer',IsSonos:true,Id:'other'}]}),/unavailable/);
});
test('stale search response is discarded after query edit', async () => {
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  const hs=fixture();let complete;
  hs.connection={sendMessagePromise:()=>new Promise(resolve=>{complete=resolve;})};
  const box=api.spotifySearch(context(hs),'media_player.essen'), input=find(box,e=>e.tag==='input');
  input.value='old';find(box,e=>e.tag==='form').fire('submit');
  input.value='new';input.fire('input');
  complete({response:{result:{items:[{uri:'spotify:album:abc'}]}}});await tick();
  assert.equal(find(box,e=>e.className==='hp-pl'),undefined);
});

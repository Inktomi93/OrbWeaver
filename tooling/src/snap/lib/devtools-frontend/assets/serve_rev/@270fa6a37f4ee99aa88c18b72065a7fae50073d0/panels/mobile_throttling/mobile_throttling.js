var be=Object.defineProperty;var A=(e,t)=>{for(var n in t)be(e,n,{get:t[n],enumerable:!0})};var zt={};A(zt,{CPUThrottlingSelector:()=>St,DEFAULT_VIEW:()=>Ft});import*as X from"../../core/common/common.js";import*as kt from"../../core/i18n/i18n.js";import*as it from"../../core/sdk/sdk.js";import*as _ from"../../models/crux-manager/crux-manager.js";import*as Wt from"../../ui/legacy/legacy.js";import*as Pt from"../../ui/lit/lit.js";import*as j from"../../ui/visual_logging/visual_logging.js";import*as Tt from"../common/common.js";var _t={};A(_t,{ActionDelegate:()=>vt,CPUPerformanceTier:()=>fe,DEFAULT_HARDWARE_CONCURRENCY_VIEW:()=>Gt,DEFAULT_SAVE_DATA_VIEW:()=>Bt,HardwareConcurrencySelector:()=>Ct,SaveDataOverrideSelect:()=>wt,ThrottlingManager:()=>B,throttlingManager:()=>Q});import"../../ui/kit/kit.js";import*as G from"../../core/common/common.js";import*as et from"../../core/host/host.js";import*as bt from"../../core/i18n/i18n.js";import*as g from"../../core/sdk/sdk.js";import*as Ht from"../../ui/components/buttons/buttons.js";import*as $ from"../../ui/legacy/legacy.js";import{Directives as mt,html as Vt,render as At}from"../../ui/lit/lit.js";import*as Rt from"../../ui/visual_logging/visual_logging.js";import*as R from"../common/common.js";var Kt=`@scope to (devtools-widget > *){.concurrency-details{margin:var(--sys-size-5) var(--sys-size-10);display:flex;align-items:center}.concurrency-details input{width:50px;margin:0}.concurrency-hidden{visibility:hidden}}
/*# sourceURL=${import.meta.resolve("./hardwareConcurrencySelector.css")} */`;var fe=g.CPUThrottlingManager.CPUPerformanceTier,C={offline:"Offline",forceDisconnectedFromNetwork:"Force disconnected from network",cpuThrottlingIsEnabled:"CPU throttling is enabled",excessConcurrency:"Exceeding the default value may degrade system performance",resetConcurrency:"Reset to the default value",hardwareConcurrency:"Hardware concurrency",hardwareConcurrencySettingLabel:"Override the value reported by `navigator.hardwareConcurrency`",noSaveDataOverride:"'Save-Data': default",saveDataOn:"'Save-Data': on",saveDataOff:"'Save-Data': off",saveDataSettingTooltip:"Override the value reported by `navigator.connection.saveData` on the page"},Te=bt.i18n.registerUIStrings("panels/mobile_throttling/ThrottlingManager.ts",C),w=bt.i18n.getLocalizedString.bind(void 0,Te),pt,B=class e extends G.ObjectWrapper.ObjectWrapper{customNetworkConditionsSetting;currentNetworkThrottlingConditionKeySetting;calibratedCpuThrottlingSetting;lastNetworkThrottlingConditions;cpuThrottlingManager;#e=R.CPUThrottlingOption.NoThrottlingOption;constructor(t){super(),this.cpuThrottlingManager=g.CPUThrottlingManager.CPUThrottlingManager.instance(),this.cpuThrottlingManager.addEventListener(g.CPUThrottlingManager.Events.RATE_CHANGED,n=>this.onCPUThrottlingRateChangedOnSDK(n.data)),this.customNetworkConditionsSetting=g.NetworkManager.customUserNetworkConditionsSetting(t),this.currentNetworkThrottlingConditionKeySetting=g.NetworkManager.activeNetworkThrottlingKeySetting(t),this.calibratedCpuThrottlingSetting=t.createSetting("calibrated-cpu-throttling",{},G.Settings.SettingStorageType.GLOBAL),this.calibratedCpuThrottlingSetting.addChangeListener(this.onCalibratedSettingChanged,this),g.NetworkManager.MultitargetNetworkManager.instance().addEventListener(g.NetworkManager.MultitargetNetworkManager.Events.CONDITIONS_CHANGED,()=>{this.lastNetworkThrottlingConditions=this.#o();let n=g.NetworkManager.MultitargetNetworkManager.instance().networkConditions();this.currentNetworkThrottlingConditionKeySetting.set(n.key)}),this.isDirty()&&g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(this.#o())}#o(){let t=this.currentNetworkThrottlingConditionKeySetting.get(),n=g.NetworkManager.getPredefinedCondition(t);return n||(this.customNetworkConditionsSetting.get().find(r=>r.key===t)??g.NetworkManager.NoThrottlingConditions)}static instance(t={forceNew:null}){let{forceNew:n,settings:i}=t;return(!pt||n)&&(pt=new e(i??G.Settings.Settings.instance())),pt}createOfflineToolbarCheckbox(){let t=new $.Toolbar.ToolbarCheckbox(w(C.offline),w(C.forceDisconnectedFromNetwork),n.bind(this),"disconnect-from-network");g.NetworkManager.MultitargetNetworkManager.instance().addEventListener(g.NetworkManager.MultitargetNetworkManager.Events.CONDITIONS_CHANGED,i),t.setChecked(g.NetworkManager.MultitargetNetworkManager.instance().isOffline());function n(){if(t.checked())g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(g.NetworkManager.OfflineConditions);else{let r=!this.lastNetworkThrottlingConditions.download&&!this.lastNetworkThrottlingConditions.upload?g.NetworkManager.NoThrottlingConditions:this.lastNetworkThrottlingConditions;g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(r)}}function i(){t.setChecked(g.NetworkManager.MultitargetNetworkManager.instance().isOffline())}return t}updatePanelIcon(){let t=[];this.cpuThrottlingManager.cpuThrottlingRate()!==R.CPUThrottlingOption.CPUThrottlingRates.NO_THROTTLING&&t.push(w(C.cpuThrottlingIsEnabled)),$.InspectorView.InspectorView.instance().setPanelWarnings("timeline",t)}cpuThrottlingOption(){return this.#e}setCPUThrottlingOption(t){this.#e!==t&&(this.#e=t,this.cpuThrottlingManager.setCPUThrottlingRate(t.rate()))}onCalibratedSettingChanged(){if(!this.#e.calibratedDeviceType)return;let t=this.#e.rate();if(t===0){this.setCPUThrottlingOption(R.CPUThrottlingOption.NoThrottlingOption);return}this.cpuThrottlingManager.setCPUThrottlingRate(t)}onCPUThrottlingRateChangedOnSDK(t){t!==R.CPUThrottlingOption.CPUThrottlingRates.NO_THROTTLING&&et.userMetrics.actionTaken(et.UserMetrics.Action.CpuThrottlingEnabled);let n=R.CPUThrottlingOption.determineOptionFromRate(t,this.#e);this.#e=n,this.updatePanelIcon()}effectiveCPUPerformanceTier(){return this.cpuThrottlingManager.effectiveCPUPerformanceTier()}setCPUPerformanceTier(t){this.cpuThrottlingManager.setCPUPerformanceTier(t)}isDirty(){let t=g.NetworkManager.MultitargetNetworkManager.instance().networkConditions(),n=this.#o();return!g.NetworkManager.networkConditionsEqual(t,n)}},Gt=(e,t,n)=>{let i=e.overrideEnabled&&e.value!==e.defaultValue,r=e.overrideEnabled&&e.value>e.defaultValue,l=o=>{let s=o.target.value;s!==""&&e.onInput(Number(s))};At(Vt`
    <style>${Kt}</style>
    <devtools-checkbox
        title=${w(C.hardwareConcurrency)}
        .checked=${e.overrideEnabled}
        ?disabled=${!e.initialized}
        .jslogContext=${"hardware-concurrency"}
        @change=${o=>e.onToggle(o.target.checked)}>
      ${w(C.hardwareConcurrency)}
      <div class="devtools-checkbox-subtitle">${w(C.hardwareConcurrencySettingLabel)}</div>
    </devtools-checkbox>
    <div class="concurrency-details">
      <input
          class="harmony-input"
          type="number"
          min="1"
          spellcheck="false"
          .value=${mt.live(e.initialized?String(e.value):"")}
          ?disabled=${!e.overrideEnabled}
          title=${w(C.hardwareConcurrencySettingLabel)}
          aria-label=${w(C.hardwareConcurrencySettingLabel)}
          jslog=${Rt.textField("hardware-concurrency").track({keydown:"Enter",change:!0})}
          @input=${l} />
      <devtools-button
          class=${mt.classMap({"concurrency-hidden":!i})}
          .iconName=${"undo"}
          .variant=${Ht.Button.Variant.ICON}
          .title=${w(C.resetConcurrency)}
          .accessibleLabel=${w(C.resetConcurrency)}
          .jslogContext=${"hardware-concurrency-reset"}
          @click=${e.onReset}>
      </devtools-button>
      <devtools-icon
          name="warning-filled"
          class=${mt.classMap({small:!0,"concurrency-hidden":!r})}
          title=${w(C.excessConcurrency)}
          aria-label=${w(C.excessConcurrency)}>
      </devtools-icon>
    </div>
  `,n,{container:{classes:["concurrency-section"]}})},Ct=class extends $.Widget.Widget{#e;#o=g.CPUThrottlingManager.CPUThrottlingManager.instance();#n;#i=!1;#t=0;#r=!1;constructor(t,n=Gt){super(t),this.#e=n}wasShown(){super.wasShown(),this.#n===void 0&&!this.#i&&this.#s(),this.requestUpdate()}async#s(){this.#i=!0;try{let t=await this.#o.getHardwareConcurrency();this.#n=t,this.#t=t,this.requestUpdate()}catch{}finally{this.#i=!1}}#a(t){t>=1&&this.#o.setHardwareConcurrency(t)}#l(t){this.#n!==void 0&&(this.#r=t,this.#a(t?this.#t:this.#n),this.requestUpdate())}#d(t){this.#n!==void 0&&(this.#t=t,this.#r&&this.#a(t),this.requestUpdate())}#c(){this.#n!==void 0&&(this.#t=this.#n,this.#r&&this.#a(this.#n),this.requestUpdate())}performUpdate(){this.#e({initialized:this.#n!==void 0,overrideEnabled:this.#r,value:this.#t,defaultValue:this.#n??0,onToggle:this.#l.bind(this),onInput:this.#d.bind(this),onReset:this.#c.bind(this)},void 0,this.contentElement)}},Bt=(e,t,n)=>{At(Vt`
    <option value=${g.EmulationModel.DataSaverOverride.UNSET} .selected=${e.selectedOption===g.EmulationModel.DataSaverOverride.UNSET}>${w(C.noSaveDataOverride)}</option>
    <option value=${g.EmulationModel.DataSaverOverride.ENABLED} .selected=${e.selectedOption===g.EmulationModel.DataSaverOverride.ENABLED}>${w(C.saveDataOn)}</option>
    <option value=${g.EmulationModel.DataSaverOverride.DISABLED} .selected=${e.selectedOption===g.EmulationModel.DataSaverOverride.DISABLED}>${w(C.saveDataOff)}</option>
  `,n,{container:{attributes:{title:w(C.saveDataSettingTooltip),"aria-label":w(C.saveDataSettingTooltip)},listeners:{change:i=>{e.onSelect(i.target.value)}}}})},wt=class extends $.Widget.Widget{#e;#o;constructor(t,n=Bt){super(t),this.#o=n,this.#e=G.Settings.Settings.instance().resolve(g.SDKSettings.dataSaverSettingDescriptor),this.performUpdate()}wasShown(){super.wasShown(),this.#e.addChangeListener(this.requestUpdate,this),this.requestUpdate()}willHide(){super.willHide(),this.#e.removeChangeListener(this.requestUpdate,this)}performUpdate(){this.#o({selectedOption:this.#e.get(),onSelect:t=>{this.#e.set(t)}},void 0,this.contentElement)}},vt=class{handleAction(t,n){return n==="network-conditions.network-online"?(g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(g.NetworkManager.NoThrottlingConditions),!0):n==="network-conditions.network-low-end-mobile"?(g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(g.NetworkManager.Slow3GConditions),!0):n==="network-conditions.network-mid-tier-mobile"?(g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(g.NetworkManager.Slow4GConditions),!0):n==="network-conditions.network-offline"?(g.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(g.NetworkManager.OfflineConditions),!0):!1}};function Q(){return B.instance()}var jt={};A(jt,{ThrottlingPresets:()=>N});import*as ft from"../../core/i18n/i18n.js";import*as v from"../../core/sdk/sdk.js";import*as M from"../common/common.js";var S={noThrottling:"No CPU and no network throttling",noInternetConnectivity:"No internet connectivity",lowTierMobile:"Low-tier mobile",slowGXCpuSlowdown:"Slow 3G & 6x CPU slowdown",slowGXCpuSlowdownCalibrated:"Slow 3G & {PH1}x CPU slowdown",midtierMobile:"Mid-tier mobile",fastGXCpuSlowdown:"Fast 3G & 4x CPU slowdown",fastGXCpuSlowdownCalibrated:"Fast 3G & {PH1}x CPU slowdown",custom:"Custom",checkNetworkAndPerformancePanels:"Check Network and Performance panels"},Se=ft.i18n.registerUIStrings("panels/mobile_throttling/ThrottlingPresets.ts",S),P=ft.i18n.getLocalizedString.bind(void 0,Se),N=class e{static getNoThrottlingConditions(){return{title:typeof v.NetworkManager.NoThrottlingConditions.title=="function"?v.NetworkManager.NoThrottlingConditions.title():v.NetworkManager.NoThrottlingConditions.title,description:P(S.noThrottling),network:v.NetworkManager.NoThrottlingConditions,cpuThrottlingOption:M.CPUThrottlingOption.NoThrottlingOption,jslogContext:"no-throttling"}}static getOfflineConditions(){return{title:typeof v.NetworkManager.OfflineConditions.title=="function"?v.NetworkManager.OfflineConditions.title():v.NetworkManager.OfflineConditions.title,description:P(S.noInternetConnectivity),network:v.NetworkManager.OfflineConditions,cpuThrottlingOption:M.CPUThrottlingOption.NoThrottlingOption,jslogContext:"offline"}}static getLowEndMobileConditions(){let t=M.CPUThrottlingOption.CalibratedLowTierMobileThrottlingOption.rate()!==0,n=t?M.CPUThrottlingOption.CalibratedLowTierMobileThrottlingOption:M.CPUThrottlingOption.LowTierThrottlingOption,i=t?P(S.slowGXCpuSlowdownCalibrated,{PH1:n.rate()}):P(S.slowGXCpuSlowdown);return{title:P(S.lowTierMobile),description:i,network:v.NetworkManager.Slow3GConditions,cpuThrottlingOption:n,jslogContext:"low-end-mobile"}}static getMidTierMobileConditions(){let t=M.CPUThrottlingOption.CalibratedMidTierMobileThrottlingOption.rate()!==0,n=t?M.CPUThrottlingOption.CalibratedMidTierMobileThrottlingOption:M.CPUThrottlingOption.MidTierThrottlingOption,i=t?P(S.fastGXCpuSlowdownCalibrated,{PH1:n.rate()}):P(S.fastGXCpuSlowdown);return{title:P(S.midtierMobile),description:i,network:v.NetworkManager.Slow4GConditions,cpuThrottlingOption:n,jslogContext:"mid-tier-mobile"}}static getCustomConditions(){return{title:P(S.custom),description:P(S.checkNetworkAndPerformancePanels),jslogContext:"custom"}}static getMobilePresets(){return[e.getMidTierMobileConditions(),e.getLowEndMobileConditions(),e.getCustomConditions()]}static getAdvancedMobilePresets(){return[e.getOfflineConditions()]}static networkPresets=[v.NetworkManager.Fast4GConditions,v.NetworkManager.Slow4GConditions,v.NetworkManager.Slow3GConditions,v.NetworkManager.OfflineConditions];static cpuThrottlingPresets=M.CPUThrottlingOption.cpuThrottlingPresets};globalThis.MobileThrottling=globalThis.MobileThrottling||{};globalThis.MobileThrottling.networkPresets=N.networkPresets;var{render:ke,html:nt,Directives:Pe}=Pt,y={cpuThrottling:"CPU throttling: {PH1}",recommendedThrottling:"{PH1} \u2013 recommended",calibrate:"Calibrate\u2026",recalibrate:"Recalibrate\u2026",disabledThrottlingPreset:"Disabled",defaultPresets:"Presets",labelCalibratedPresets:"Calibrated presets"},Me=kt.i18n.registerUIStrings("panels/mobile_throttling/CPUThrottlingSelector.ts",y),U=kt.i18n.getLocalizedString.bind(void 0,Me),qt=new WeakMap,Ft=(e,t,n)=>{let i=e.currentOption.title(),r=e.throttling.low||e.throttling.mid,l=U(r?y.recalibrate:y.calibrate);function o(s){let a=s.target;if(!a)return;let u=a.selectedOptions[0];if(!u)return;let h=qt.get(u);h?e.onSelect(h):(e.onCalibrateClick(),s.consume(!0),a.value=String(e.currentOption.calibratedDeviceType??e.currentOption.rate()))}ke(nt`${e.groups.map(s=>nt` <optgroup
        label=${s.name}
        title=${s.name}
      >
        ${s.items.map(a=>{let u=a===e.recommendedOption?U(y.recommendedThrottling,{PH1:a.title()}):a.title(),h=a.rate();return nt`
            <option
              ${Pe.ref(m=>m&&qt.set(m,a))}
              .value=${String(a.calibratedDeviceType??h)}
              .selected=${e.currentOption===a}
              ?disabled=${h===0}
              title=${u}
              aria-label=${u}
              jslog=${j.item(a.jslogContext).track({click:!0})}
            >
              ${u}
            </option>
          `})}
        ${s.name===U(y.labelCalibratedPresets)?nt`<option
              .value=${"-1"}
              title=${l}
              aria-label=${l}
              jslog=${j.action("cpu-throttling-selector-calibrate").track({click:!0})}
            >
              ${l}
            </option>`:Pt.nothing}
      </optgroup>`)}`,n,{container:{listeners:{change:o},attributes:{title:U(y.cpuThrottling,{PH1:i}),"aria-label":U(y.cpuThrottling,{PH1:i}),jslog:`${j.dropDown("cpu-throttling").track({change:!0})}`}}})},St=class e extends Wt.Widget.Widget{#e;#o=null;#n=[];#i;#t;#r=it.CPUThrottlingManager.CPUThrottlingManager.instance();static createForGlobalConditions(t){let n=t.createChild("select"),i=new e(n);return i.show(t,void 0,!0),i.performUpdate(),i}constructor(t,n=Ft){super(t),this.#e=Q().cpuThrottlingOption(),this.#i=X.Settings.Settings.instance().createSetting("calibrated-cpu-throttling",{},X.Settings.SettingStorageType.GLOBAL),this.#g(),this.#t=n,this.performUpdate()}set recommendedOption(t){this.#o=t,this.requestUpdate()}#s=()=>{let t=Tt.CPUThrottlingOption.CalibratedMidTierMobileThrottlingOption;t.rate()===0&&(t=Tt.CPUThrottlingOption.MidTierThrottlingOption),this.recommendedOption=t};wasShown(){super.wasShown(),this.#r.addEventListener(it.CPUThrottlingManager.Events.RATE_CHANGED,this.#a,this),this.#i.addChangeListener(this.#l,this),_.CrUXManager.instance().addEventListener(_.Events.FIELD_DATA_CHANGED,this.#s),this.#s(),this.#a()}willHide(){super.willHide(),this.#i.removeChangeListener(this.#l,this),this.#r.removeEventListener(it.CPUThrottlingManager.Events.RATE_CHANGED,this.#a,this),_.CrUXManager.instance().removeEventListener(_.Events.FIELD_DATA_CHANGED,this.#s)}#a(){this.#e=Q().cpuThrottlingOption(),this.requestUpdate()}#l(){this.#g(),this.requestUpdate()}#d(t){Q().setCPUThrottlingOption(t)}#c(){X.Revealer.reveal(this.#i),this.requestUpdate()}#g(){this.#n=[{name:U(y.disabledThrottlingPreset),items:N.cpuThrottlingPresets.filter(t=>t.rate()===1&&!t.calibratedDeviceType)},{name:U(y.defaultPresets),items:N.cpuThrottlingPresets.filter(t=>!t.calibratedDeviceType&&t.rate()>1)},{name:U(y.labelCalibratedPresets),items:N.cpuThrottlingPresets.filter(t=>t.calibratedDeviceType)}]}performUpdate(){let t={recommendedOption:this.#o,currentOption:this.#e,groups:this.#n,throttling:this.#i.get(),onSelect:this.#d.bind(this),onCalibrateClick:this.#c.bind(this)};this.#t(t,void 0,this.contentElement)}};var Xt={};A(Xt,{NetworkPanelIndicator:()=>yt});import*as Qt from"../../core/common/common.js";import*as Ut from"../../core/i18n/i18n.js";import*as O from"../../core/sdk/sdk.js";import*as Nt from"../../ui/legacy/legacy.js";var ot={networkThrottlingIsEnabled:"Network throttling is enabled",requestsMayBeOverridden:"Requests may be overridden locally. See the Sources panel.",requestsMayBeBlocked:"Requests may be blocked. See the Request conditions panel."},Ne=Ut.i18n.registerUIStrings("panels/mobile_throttling/NetworkPanelIndicator.ts",ot),Mt=Ut.i18n.getLocalizedString.bind(void 0,Ne),yt=class{constructor(){if(!Nt.InspectorView.InspectorView.instance().hasPanel("network"))return;let t=O.NetworkManager.MultitargetNetworkManager.instance();t.addEventListener(O.NetworkManager.MultitargetNetworkManager.Events.CONDITIONS_CHANGED,n),t.addEventListener(O.NetworkManager.MultitargetNetworkManager.Events.BLOCKED_PATTERNS_CHANGED,n),t.addEventListener(O.NetworkManager.MultitargetNetworkManager.Events.INTERCEPTORS_CHANGED,n),Qt.Settings.Settings.instance().resolve(O.SDKSettings.cacheDisabledSettingDescriptor).addChangeListener(n,this),n();function n(){let i=[];t.isThrottling()&&i.push(Mt(ot.networkThrottlingIsEnabled)),O.NetworkManager.MultitargetNetworkManager.instance().isIntercepting()&&i.push(Mt(ot.requestsMayBeOverridden)),t.isBlocking()&&i.push(Mt(ot.requestsMayBeBlocked)),Nt.InspectorView.InspectorView.instance().setPanelWarnings("network",i)}}};var oe={};A(oe,{DEFAULT_VIEW:()=>ee,Events:()=>ne,NetworkThrottlingSelect:()=>J,getRecommendedNetworkConditions:()=>ie});import*as D from"../../core/common/common.js";import*as Et from"../../core/i18n/i18n.js";import*as Jt from"../../core/platform/platform.js";import*as p from"../../core/sdk/sdk.js";import*as Y from"../../models/crux-manager/crux-manager.js";import*as Zt from"../../ui/legacy/legacy.js";import*as ye from"../../ui/lit/lit.js";import*as I from"../../ui/visual_logging/visual_logging.js";import*as te from"../utils/utils.js";var{render:Ue,html:rt,Directives:Yt}=ye,b={disabled:"Disabled",presets:"Presets",custom:"Custom",blockingGroup:"Blocking",sS:"{PH1}: {PH2}",addS:"Add {PH1}",add:"Add\u2026",recommendedThrottling:"{PH1} \u2013 recommended"},De=Et.i18n.registerUIStrings("panels/mobile_throttling/NetworkThrottlingSelector.ts",b),T=Et.i18n.getLocalizedString.bind(void 0,De),Dt=new WeakMap,ee=(e,t,n)=>{let i=s=>typeof s.title=="function"?s.title():s.title,r=(s,a)=>`${I.item(Jt.StringUtilities.toKebabCase("i18nTitleKey"in a&&a.i18nTitleKey||i(a))).track({click:!0})}`,l=e.selectedConditions;function o(s){let a=s.target;if(!a)return;let u=a.selectedOptions[0];if(!u)return;let h=Dt.get(u);h?(l=h,e.onSelect(h)):(e.onAddCustomConditions(),s.consume(!0),l&&(a.value=i(l)))}t.focusAndHighlight=()=>{n.focus(),te.PanelUtils.highlightElement(n)},Ue(rt`${e.throttlingGroups.map(s=>rt`<optgroup
            label=${s.title}>
            ${s.items.map(a=>rt`<option
              ${Yt.ref(u=>u&&Dt.set(u,a))}
              .selected=${l?p.NetworkManager.networkConditionsEqual(a,l):s===e.throttlingGroups[0]}
              value=${i(a)}
              aria-label=${T(b.sS,{PH1:s.title,PH2:i(a)})}
              jslog=${r(s,a)}>
                ${a===e.recommendedConditions?T(b.recommendedThrottling,{PH1:i(a)}):i(a)}
            </option>`)}
        </optgroup>`)}
        <optgroup label=${e.customConditionsGroup.title}>
          ${e.customConditionsGroup.items.map(s=>rt`<option
              ${Yt.ref(a=>a&&Dt.set(a,s))}
              .selected=${!!(l&&p.NetworkManager.networkConditionsEqual(s,l))}
              value=${i(s)}
              aria-label=${T(b.sS,{PH1:e.customConditionsGroup.title,PH2:i(s)})}
              jslog=${I.item("custom-network-throttling-item").track({click:!0})}>
                ${s===e.recommendedConditions?T(b.recommendedThrottling,{PH1:i(s)}):i(s)}
          </option>`)}
          <option
            value=${T(b.add)}
            aria-label=${T(b.addS,{PH1:e.customConditionsGroup.title})}
            jslog=${I.action("add").track({click:!0})}>
              ${T(b.add)}
          </option>
        </optgroup>`,n,{container:{listeners:{change:o},attributes:{disabled:e.disabled,"aria-label":e.title,jslog:`${I.dropDown(e.jslogContext).track({change:!0})}`}}})},ne=(t=>(t.CONDITIONS_CHANGED="ConditionsChanged",t))(ne||{});function ie(e){if(e?.percentiles){let t=Number(e.percentiles.p75);return p.NetworkManager.getRecommendedNetworkPreset(t)}return null}var Ee=D.ObjectWrapper.eventMixin(Zt.Widget.Widget),J=class e extends Ee{#e;#o;#n=null;#i;#t;#r;#s;#a={};#l=e.Variant.GLOBAL_CONDITIONS;#d=!1;#c=!1;#g=[];static createForGlobalConditions(t,n){let i=t.createChild("select"),r=new e(i,{title:n});return r.bindToGlobalConditions=!0,r.show(t,void 0,!0),r.performUpdate(),r}constructor(t,n={},i=D.Settings.Settings.instance(),r=ee){super(t),this.#e=i,this.#o=p.NetworkManager.customUserNetworkConditionsSetting(i),this.#i=n.jslogContext,this.#t=n.currentConditions,this.#r=n.title,this.#s=r,this.performUpdate()}wasShown(){super.wasShown(),this.#o.addChangeListener(this.requestUpdate,this),this.#c&&(this.#p(),this.#u(),this.#m()),this.requestUpdate()}willHide(){super.willHide(),this.#o.removeChangeListener(this.requestUpdate,this),D.EventTarget.removeEventListeners(this.#g)}get disabled(){return this.#d}set disabled(t){this.#d=t,this.requestUpdate()}get recommendedConditions(){return this.#n}set recommendedConditions(t){this.#n=t,this.requestUpdate()}get currentConditions(){return this.#t}set currentConditions(t){this.#t=t,this.requestUpdate()}get jslogContext(){return this.#i}set jslogContext(t){this.#i=t,this.requestUpdate()}#h=t=>{let n=t.data;"block"in n||p.NetworkManager.MultitargetNetworkManager.instance().setNetworkConditions(n)};#u=()=>{this.currentConditions=p.NetworkManager.MultitargetNetworkManager.instance().networkConditions()};#m=()=>{let n=Y.CrUXManager.instance().getSelectedFieldMetricData("round_trip_time");this.recommendedConditions=ie(n)};#p(){this.#g.push(p.NetworkManager.MultitargetNetworkManager.instance().addEventListener(p.NetworkManager.MultitargetNetworkManager.Events.CONDITIONS_CHANGED,this.#u),Y.CrUXManager.instance().addEventListener(Y.Events.FIELD_DATA_CHANGED,this.#m))}set bindToGlobalConditions(t){t!==this.#c&&(this.#c=t,t?(this.#i=p.NetworkManager.activeNetworkThrottlingKeySetting(this.#e).name,B.instance(),this.#t=p.NetworkManager.MultitargetNetworkManager.instance().networkConditions(),this.addEventListener("ConditionsChanged",this.#h),this.isShowing()&&this.#p(),this.#m()):(this.removeEventListener("ConditionsChanged",this.#h),D.EventTarget.removeEventListeners(this.#g)),this.requestUpdate())}get variant(){return this.#l}set variant(t){this.#l=t,this.requestUpdate()}get title(){return this.#r}set title(t){this.#r=t,this.requestUpdate()}focusAndHighlight(){this.#a.focusAndHighlight?.()}performUpdate(){let t=p.NetworkManager.customUserNetworkConditionsSetting(this.#e),n=t.get(),i=()=>{D.Revealer.reveal(t)},r=a=>{this.dispatchEventToListeners("ConditionsChanged",a)},l=[];switch(this.#l){case e.Variant.GLOBAL_CONDITIONS:l.push({title:T(b.disabled),items:[p.NetworkManager.NoThrottlingConditions]},{title:T(b.presets),items:[p.NetworkManager.Fast4GConditions,p.NetworkManager.Slow4GConditions,p.NetworkManager.Slow3GConditions,p.NetworkManager.OfflineConditions]});break;case e.Variant.INDIVIDUAL_REQUEST_CONDITIONS:l.push({title:T(b.blockingGroup),items:[p.NetworkManager.BlockingConditions]},{title:T(b.presets),items:[p.NetworkManager.Fast4GConditions,p.NetworkManager.Slow4GConditions,p.NetworkManager.Slow3GConditions]});break}let o={title:T(b.custom),items:n},s={recommendedConditions:this.#n,selectedConditions:this.#t,jslogContext:this.#i,title:this.#r,disabled:this.#d,onSelect:r,onAddCustomConditions:i,throttlingGroups:l,customConditionsGroup:o};this.#s(s,this.#a,this.contentElement)}};(t=>{let e;(r=>(r.GLOBAL_CONDITIONS="global-conditions",r.INDIVIDUAL_REQUEST_CONDITIONS="individual-request-conditions"))(e=t.Variant||={})})(J||={});var Ce={};A(Ce,{CPUThrottlingCard:()=>ut,CPU_THROTTLING_CARD_DEFAULT_VIEW:()=>he,DEFAULT_VIEW:()=>pe,ThrottlingSettingsTab:()=>$t});import"../../ui/components/lists/lists.js";import"../../ui/kit/kit.js";import*as ct from"../../core/common/common.js";import*as K from"../../core/i18n/i18n.js";import*as ce from"../../core/platform/platform.js";import*as Lt from"../../core/sdk/sdk.js";import*as W from"../../ui/components/buttons/buttons.js";import*as ht from"../../ui/legacy/legacy.js";import{Directives as gt,html as f,nothing as H,render as ge}from"../../ui/lit/lit.js";import*as V from"../../ui/visual_logging/visual_logging.js";import*as ue from"../common/common.js";import*as xt from"../../core/i18n/i18n.js";import*as q from"../../core/sdk/sdk.js";import*as lt from"../common/common.js";var se={runningCalibration:"Running CPU calibration, don\u2019t leave this tab or close DevTools"},xe=xt.i18n.registerUIStrings("panels/mobile_throttling/CalibrationController.ts",se),Oe=xt.i18n.getLocalizedString.bind(void 0,xe),Le=250,st=1e3,at=264;function re(e){return Number(e.toFixed(2))}var dt=class{#e;#o;#n;#i;#t="idle";async start(){let t=q.TargetManager.TargetManager.instance().primaryPageTarget();if(!t)return!1;let n=t.model(q.RuntimeModel.RuntimeModel),i=t.model(q.EmulationModel.EmulationModel);if(!n||!i)return!1;this.#t="running",this.#e=n,this.#o=i,this.#n=t.inspectedURL();function r(l){let o=document.createElement("span");o.textContent=l,document.body.append(o),document.body.style.cssText=`
        font-family: system-ui, sans-serif;
        height: 100vh;
        margin: 0;
        background-color: antiquewhite;
        font-size: 18px;
        text-align: center;

        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      `;let s=document.createElement("span");document.body.append(s),s.id="moon",s.textContent="\u{1F311}",s.style.cssText="font-size: 5em"}return await t.pageAgent().invoke_navigate({url:"about:blank"}),await n.agent.invoke_evaluate({expression:`
          (${r})(${JSON.stringify(Oe(se.runningCalibration))});

          window.runBenchmark = () => {
            window.runs = window.runs ?? 0;
            moon.textContent = ['\u{1F311}', '\u{1F312}', '\u{1F313}', '\u{1F314}', '\u{1F315}', '\u{1F316}', '\u{1F317}', '\u{1F318}'][window.runs++ % 8];
            return (${$e})(${Le});
          }`}),await this.#s(),!0}async#r(t){if(this.#t!=="running")throw this.#i=void 0,new Error("Calibration has been canceled");await this.#o.setCPUThrottlingRate(t)}async#s(){if(this.#t!=="running")throw this.#i=void 0,new Error("Calibration has been canceled");let{result:t}=await this.#e.agent.invoke_evaluate({expression:"runBenchmark()"});if(!Number.isFinite(t.value)){let n=`unexpected score from benchmark: ${t.value}`;throw t.description&&(n+=`
${t.description}`),new Error(n)}return t.value}async*iterator(){let t=this,n=!1;yield{progress:0};let i=new Map;async function r(h){let m=i.get(h);if(m!==void 0)return m;await t.#r(h);let k=await t.#s();return i.set(h,k),k}async function*l(h,m,k){let F={rate:m,score:await r(m)},L={rate:k,score:await r(k)},E=0,z=0,tt=8;for(;z++<tt;){E=re((L.rate+F.rate)/2);let x=await r(E);if(Math.abs(h-x)<10)break;x<h?(L.rate=E,L.score=x):(F.rate=E,F.score=x),yield{progress:z/tt/2+(n?.5:0)}}return re(E)}this.#i={};let o=await r(1);if(o<st&&(i.clear(),o=await r(1),o<st)){if(o<at){this.#i={low:lt.CPUThrottlingOption.CalibrationError.DEVICE_TOO_WEAK,mid:lt.CPUThrottlingOption.CalibrationError.DEVICE_TOO_WEAK,actualScore:o};return}this.#i={mid:lt.CPUThrottlingOption.CalibrationError.DEVICE_TOO_WEAK},n=!0}let s=1,a=o/at*1.5,u=yield*l(at,s,a);if(this.#i.low=u,!this.#i.mid){n=!0,yield{progress:.5};let h=st/at,m=u/h,k=yield*l(st,m-m/4,m+m/4);this.#i.mid=k}this.#i.actualScore=o,yield{progress:1}}abort(){this.#t==="running"&&(this.#t="aborting")}result(){return this.#i}async end(){this.#t!=="idle"&&(this.#t="idle",this.#n.startsWith("chrome://")?await this.#e.agent.invoke_evaluate({expression:"history.back()"}):await this.#e.agent.invoke_evaluate({expression:`window.location.href = ${JSON.stringify(this.#n)}`}))}};function $e(e=1e3){let t=e/2;function n(){let r=Date.now(),l=0;for(;Date.now()-r<t;){let s="";for(let a=0;a<1e4;a++)s+="a";if(s.length===1)throw new Error("will never happen, but prevents compiler optimizations");l++}let o=(Date.now()-r)/1e3;return Math.round(l/10/o)}function i(){let r=[],l=[];for(let u=0;u<1e5;u++)r[u]=l[u]=u;let o=Date.now(),s=0;for(;s%10!==0||Date.now()-o<t;){let u=s%2===0?r:l,h=s%2===0?l:r;for(let m=0;m<u.length;m++)h[m]=u[m];s++}let a=(Date.now()-o)/1e3;return Math.round(s/10/a)}return(n()+i())/2}var ae=`.add-conditions-button{margin:var(--sys-size-5) 0;border:none}.conditions-list{flex:auto;&:has(.list-item){margin-top:var(--sys-size-3)}}.settings-container{display:flex;overflow-x:auto}.settings-container::-webkit-scrollbar{-webkit-appearance:none;height:var(--sys-size-4)}.settings-container::-webkit-scrollbar-thumb{border-radius:var(--sys-shape-corner-extra-small);background-color:var(--sys-color-primary)}.setting{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;gap:var(--sys-size-3);padding:var(--sys-size-4);flex-shrink:0;width:calc(var(--sys-size-19) - var(--sys-size-4))}.input{width:100%}.conditions-list-item{padding:var(--sys-size-2) var(--sys-size-3);height:var(--sys-size-12);display:flex;align-items:center;position:relative;flex:auto 1 1}.conditions-list-text{white-space:nowrap;text-overflow:ellipsis;overflow:hidden;flex-basis:var(--sys-size-24);user-select:none;color:var(--sys-color-on-surface);text-align:center;position:relative}.conditions-list-text:last-child{flex-basis:var(--sys-size-19);text-align:left}.conditions-list-title{text-align:start;display:flex;flex-grow:1;align-items:flex-start}.conditions-list-title-text{flex:auto;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}.conditions-list-separator{flex:0 0 var(--sys-size-1);background-color:var(--sys-color-divider);height:var(--sys-size-13);margin:0 var(--sys-size-3)}.settings-card-container-wrapper{scrollbar-gutter:stable;padding:var(--sys-size-8) 0;overflow:auto;position:absolute;inset:var(--sys-size-8) 0 0}.settings-card-container{display:flex;flex-direction:column;align-items:center;gap:var(--sys-size-9)}.cpu-preset-section{padding:var(--sys-size-7);display:flex;justify-content:space-between}.cpu-preset-result.not-calibrated{font-style:italic}.cpu-preset-calibrate{flex-direction:column;gap:var(--sys-size-7)}.cpu-preset-calibrate .button-container{display:flex;gap:var(--sys-size-5)}.cpu-preset-calibrate .text-container{display:flex;flex-direction:column;gap:var(--sys-size-5)}.text-with-icon{display:flex;align-items:center;gap:var(--sys-size-3)}.conditions-list-header{font-weight:bold;border-bottom:var(--sys-size-1) solid var(--sys-color-divider)}.editor-container{display:flex;flex-direction:column;align-items:stretch;flex:none;background:var(--sys-color-surface3);overflow:hidden}.editor-content{flex:auto;display:flex;flex-direction:column;align-items:stretch}.editor-content input{margin-right:10px}.editor-content input.error-input{background-color:var(--sys-color-cdt-base-container)}.editor-buttons{flex:none;display:flex;flex-direction:row;align-items:center;justify-content:flex-start;padding:5px;gap:var(--sys-size-6)}.list-widget-input-validation-error{color:var(--sys-color-error);margin:0 5px}.editor-container ~ .add-conditions-button{display:none}
/*# sourceURL=${import.meta.resolve("./throttlingSettingsTab.css")} */`;var{widget:Ie}=ht.Widget,d={defaultProfiles:"Default profiles",customProfiles:"Custom profiles",addCustomProfile:"Add profile",dms:"{PH1} `ms`",profileName:"Profile name",download:"Download",upload:"Upload",latency:"Latency",packetLoss:"Packet Loss",calibratedLowTierMobile:"Low-tier mobile device",calibratedMidTierMobile:"Mid-tier mobile device",packetQueueLength:"Packet Queue Length",packetReordering:"Packet Reordering",packet:"packet",optional:"optional",profileNameCharactersLengthMust:"Profile name length must be between 1 and {PH1} characters",sMustBeANumberBetweenSkbsToSkbs:"{PH1} must be a number between {PH2} `kbit/s` to {PH3} `kbit/s` inclusive",latencyMustBeAnIntegerBetweenSms:"Latency must be an integer between {PH1} `ms` to {PH2} `ms` inclusive",packetLossMustBeAnIntegerBetweenSpct:"Packet Loss must be a number between {PH1} `%` to {PH2} `%` inclusive",packetQueueLengthMustBeAnIntegerGreaterOrEqualToZero:"Packet queue length must be greater than or equal to 0",dskbits:"{PH1} `kbit/s`",fsmbits:"{PH1} `Mbit/s`",on:"On",off:"Off",cpuThrottlingPresets:"CPU throttling presets",calibrate:"Calibrate",recalibrate:"Recalibrate",continue:"Continue",cancel:"Cancel",save:"Save",add:"Add",needsCalibration:"Needs calibration",calibrationCTA:"To use the CPU throttling presets, run the calibration process to determine the ideal throttling rate for your device",cpuCalibrationDescription:"These presets throttle your CPU to approximate the performance of typical low or mid-tier mobile devices",calibrationConfirmationPrompt:"Calibration will take ~5 seconds, and temporarily navigate away from your current page. Do you wish to continue?",calibrationWarningHighCPU:"CPU utilization is too high",calibrationWarningRunningOnBattery:"Device is running on battery. Plug in charger for best results.",calibrationWarningLowBattery:"Device battery is low (<20%). Results may be impacted by CPU throttling.",dSlowdown:"{PH1}\xD7 slowdown"},Ke=K.i18n.registerUIStrings("panels/mobile_throttling/ThrottlingSettingsTab.ts",d),c=K.i18n.getLocalizedString.bind(void 0,Ke);function He(e){let t={state:""};return typeof PressureObserver>"u"?Promise.resolve(t):new Promise(n=>{let i=new PressureObserver(l=>{t.state=l.at(-1).state,n(t)}),r=()=>{i.disconnect(),n(t)};if(e.aborted){r();return}e.addEventListener("abort",r,{once:!0}),i.observe("cpu",{sampleInterval:1e3}).catch(()=>{r()})})}var he=(e,t,n)=>{let i=(u,h)=>f`
    <div class="text-with-icon">
      <devtools-icon name=${h}></devtools-icon>
      ${u}
    </div>
  `,r=e.state==="cta"||e.state==="prompting",l=e.state==="prompting"?c(d.continue):e.hasCalibrated?c(d.recalibrate):c(d.calibrate),o=e.state==="prompting"||e.state==="calibrating",s=e.state==="cta"&&!e.hasCalibrated||e.state==="prompting",a=e.state==="calibrating";ge(f`
        <devtools-card heading=${c(d.cpuThrottlingPresets)}>
          <span>${c(d.cpuCalibrationDescription)}</span>
          <div class="cpu-preset-section">
            ${c(d.calibratedLowTierMobile)}
            <div class=${gt.classMap({"cpu-preset-result":!0,"not-calibrated":e.lowNotCalibrated})}>
              ${e.lowResultText}
            </div>
          </div>
          <div class="cpu-preset-section">
            ${c(d.calibratedMidTierMobile)}
            <div class=${gt.classMap({"cpu-preset-result":!0,"not-calibrated":e.midNotCalibrated})}>
              ${e.midResultText}
            </div>
          </div>
          <div class="cpu-preset-section cpu-preset-calibrate">
            <div class="button-container">
              <devtools-button
                class="calibrate-button"
                style=${r?"":"display: none"}
                .variant=${W.Button.Variant.PRIMARY}
                .jslogContext=${"throttling.calibrate"}
                @click=${e.onCalibrateClick}>
                ${l}
              </devtools-button>
              <devtools-button
                class="cancel-button"
                style=${o?"":"display: none"}
                .variant=${W.Button.Variant.OUTLINED}
                .jslogContext=${"throttling.calibrate-cancel"}
                @click=${e.onCancelClick}>
                ${c(d.cancel)}
              </devtools-button>
            </div>
            <div
              class="text-container"
              style=${s?"":"display: none"}>
              ${e.state==="cta"&&!e.hasCalibrated?i(c(d.calibrationCTA),"info"):H}
              ${e.state==="prompting"?f`
                ${e.warnings.map(u=>i(u,"warning"))}
                ${i(c(d.calibrationConfirmationPrompt),"info")}
              `:H}
            </div>
            <devtools-progress
              no-stop-button
              style=${a?"":"display: none"}
              .worked=${e.progressWorked}
              .totalWork=${1}>
            </devtools-progress>
          </div>
        </devtools-card>
      `,n)},ut=class extends ht.Widget.Widget{#e;computePressurePromise;computePressureAbortController;controller;state="cta";warnings=[];#o;#n=0;constructor(t,n=he){super(t),this.#o=n,this.performUpdate()}wasShown(){super.wasShown(),this.computePressureAbortController||(this.computePressureAbortController=new AbortController,this.computePressurePromise=He(this.computePressureAbortController.signal)),this.state="cta",this.performUpdate()}willHide(){super.willHide(),this.computePressureAbortController?.abort(),this.computePressureAbortController=void 0,this.computePressurePromise=void 0,this.controller&&this.controller.abort()}performUpdate(){!this.#e&&ct.Settings.Settings.hasInstance()&&(this.#e=ct.Settings.Settings.instance().createSetting("calibrated-cpu-throttling",{},ct.Settings.SettingStorageType.GLOBAL)),this.state!=="calibrating"&&(this.controller=void 0);let t=this.#e?.get()??{},n=!!(t.low||t.mid),i=r=>r===void 0?c(d.needsCalibration):typeof r=="string"?ue.CPUThrottlingOption.calibrationErrorToString(r):typeof r!="number"?`Invalid: ${r}`:c(d.dSlowdown,{PH1:r.toFixed(1)});this.#o({state:this.state,hasCalibrated:n,lowResultText:i(t.low),lowNotCalibrated:t.low===void 0,midResultText:i(t.mid),midNotCalibrated:t.mid===void 0,warnings:this.warnings,progressWorked:this.#n,onCalibrateClick:()=>{this.calibrateButtonClicked()},onCancelClick:()=>this.cancelButtonClicked()},void 0,this.element)}async getCalibrationWarnings(){let t=[];if(this.computePressurePromise){let i=await this.computePressurePromise;(i.state==="critical"||i.state==="serious")&&t.push(c(d.calibrationWarningHighCPU))}let n=await navigator.getBattery();return n.charging?n.level<.2&&t.push(c(d.calibrationWarningLowBattery)):t.push(c(d.calibrationWarningRunningOnBattery)),t}async calibrateButtonClicked(){this.state==="cta"?(this.warnings=await this.getCalibrationWarnings(),this.state="prompting",this.requestUpdate()):this.state==="prompting"&&(this.state="calibrating",this.requestUpdate(),this.runCalibration())}cancelButtonClicked(){this.controller?this.controller.abort():(this.state="cta",this.requestUpdate())}async runCalibration(){this.#n=0,this.requestUpdate(),this.controller=new dt;try{if(!await this.controller.start()){console.error("Calibration failed to start");return}for await(let n of this.controller.iterator())this.#n=n.progress,this.requestUpdate()}catch(n){console.error(n)}finally{await this.controller.end()}let t=this.controller.result();t&&(t.low||t.mid)&&this.#e&&(this.#e.set(t),this.#n=1,this.requestUpdate(),await new Promise(n=>setTimeout(n,200))),this.state="cta",this.requestUpdate()}};function Ve(e){let t=e.match(/USER_CUSTOM_SETTING_(\d+)/);return t?.[1]?parseInt(t[1],10):0}function me(e){return typeof e.title=="function"?e.title():e.title}function le(){let e=c(d.profileName),t=[c(d.download),c(d.upload),c(d.latency),c(d.packetLoss),c(d.packetQueueLength),c(d.packetReordering)];return f`
    <div class="conditions-list-item conditions-list-header">
      <div class="conditions-list-text conditions-list-title" title=${e}>
        <div class="conditions-list-title-text">${e}</div>
      </div>
      ${t.map(n=>f`
        <div class="conditions-list-separator"></div>
        <div class="conditions-list-text" title=${n}>${n}</div>
      `)}
    </div>
  `}function Ot(e){let t=me(e),n=de(e.download),i=de(e.upload),r=c(d.dms,{PH1:e.latency}),l=Re(e.packetLoss??0),o=String(e.packetQueueLength??0),s=e.packetReordering?c(d.on):c(d.off);return f`
    <div class="conditions-list-item">
      <div class="conditions-list-text conditions-list-title" title=${t}>
        <div class="conditions-list-title-text">${t}</div>
      </div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${n}</div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${i}</div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${r}</div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${l}</div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${o}</div>
      <div class="conditions-list-separator"></div>
      <div class="conditions-list-text">${s}</div>
    </div>
  `}function Ae(e){let t=e.editingIndex===e.customConditions.length,n=c(d.optional),i=[{name:"title",labelText:c(d.profileName),placeholder:"",isOptional:!1},{name:"download",labelText:c(d.download),placeholder:K.i18n.lockedString("kbit/s"),isOptional:!0},{name:"upload",labelText:c(d.upload),placeholder:K.i18n.lockedString("kbit/s"),isOptional:!0},{name:"latency",labelText:c(d.latency),placeholder:K.i18n.lockedString("ms"),isOptional:!0},{name:"packetLoss",labelText:c(d.packetLoss),placeholder:K.i18n.lockedString("percent"),isOptional:!0},{name:"packetQueueLength",labelText:c(d.packetQueueLength),placeholder:c(d.packet),isOptional:!0}],r=Object.values(e.validationErrors).filter(Boolean),l=r.length>0;return f`
    <div
        class="editor-container"
        jslog=${V.pane("editor").track({resize:!0})}
        @keydown=${o=>{ce.KeyboardUtilities.isEscKey(o)&&(o.consume(!0),e.onCancelEdit())}}>
      <div
          class="editor-content"
          @keydown=${o=>{o.key==="Enter"&&(o.consume(!0),e.onCommitEdit())}}>
        <div class="settings-container">
          ${i.map((o,s)=>{let a=e.showValidationErrors&&!!e.validationErrors[o.name];return f`
              <div class="setting">
                <div>${o.labelText}</div>
                <div>
                  <input
                      class=${gt.classMap({"harmony-input":!0,input:!0,"error-input":a})}
                      type="text"
                      ?autofocus=${s===0}
                      placeholder=${o.placeholder}
                      aria-label=${o.labelText}
                      aria-description=${n}
                      aria-invalid=${a?"true":"false"}
                      .value=${gt.live(e.editingValues[o.name])}
                      jslog=${V.textField().track({change:!0,keydown:"Enter"}).context(o.name)}
                      @input=${u=>e.onEditorInput(o.name,u.target.value)}>
                  <div style=${o.isOptional?"":"visibility: hidden"}>
                    ${n}
                  </div>
                </div>
              </div>
            `})}
          <div class="setting">
            <div>${c(d.packetReordering)}</div>
            <div>
              <devtools-checkbox
                  class="input"
                  aria-label=${c(d.packetReordering)}
                  aria-description=${n}
                  .checked=${e.editingValues.packetReordering}
                  .jslogContext=${"packetReordering"}
                  @change=${o=>e.onEditorInput("packetReordering",o.target.checked)}>
              </devtools-checkbox>
              <div style="visibility: hidden">
                ${n}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="editor-buttons">
        <devtools-button
            .variant=${W.Button.Variant.OUTLINED}
            .jslogContext=${"cancel"}
            jslog=${V.action("cancel").track({click:!0})}
            @click=${e.onCancelEdit}>
          ${c(d.cancel)}
        </devtools-button>
        <devtools-button
            .variant=${W.Button.Variant.PRIMARY}
            .jslogContext=${"commit"}
            .disabled=${l}
            @click=${e.onCommitEdit}>
          ${c(t?d.add:d.save)}
        </devtools-button>
      </div>
      <div class="list-widget-input-validation-error" role="alert" aria-live="polite">
        ${e.showValidationErrors&&l?r.map((o,s)=>f`${s>0?f`<br>`:H}${o}`):H}
      </div>
    </div>
  `}var pe=(e,t,n)=>{let i=e.editingIndex,r=i!==null?e.customConditions.slice(0,i):e.customConditions,l=i!==null?e.customConditions.slice(i+1):[];ge(f`
        <style>${ae}</style>
        <div class="settings-card-container-wrapper">
          <div class="settings-card-container throttling-conditions-settings">
            ${Ie(ut)}
            <devtools-card heading=${c(d.defaultProfiles)}>
              <div>
                ${le()}
                <devtools-list class="conditions-list">
                  ${e.presets.map(o=>Ot(o))}
                </devtools-list>
              </div>
            </devtools-card>
            <devtools-card heading=${c(d.customProfiles)}>
              <div>
                ${le()}
                ${r.length>0?f`
                  <devtools-list
                      class="conditions-list"
                      editable
                      deletable
                      @edit=${o=>e.onBeginEdit(o.detail.index)}
                      @delete=${o=>e.onRemoveCustomProfile(o.detail.index)}>
                    ${r.map(o=>Ot(o))}
                  </devtools-list>
                `:H}
                ${i!==null?Ae(e):H}
                ${i!==null&&l.length>0?f`
                  <devtools-list
                      class="conditions-list"
                      editable
                      deletable
                      @edit=${o=>e.onBeginEdit(i+1+o.detail.index)}
                      @delete=${o=>e.onRemoveCustomProfile(i+1+o.detail.index)}>
                    ${l.map(o=>Ot(o))}
                  </devtools-list>
                `:H}
                <devtools-button
                  class="add-conditions-button"
                  .variant=${W.Button.Variant.OUTLINED}
                  .iconName=${"plus"}
                  .jslogContext=${"network.add-conditions"}
                  @click=${e.onAddCustomProfile}>
                  ${c(d.addCustomProfile)}
                </devtools-button>
              </div>
            </devtools-card>
          </div>
        </div>
      `,n,{container:{attributes:{jslog:`${V.pane("throttling-conditions")}`}}})},Z={title:"",download:"",upload:"",latency:"",packetLoss:"",packetQueueLength:"",packetReordering:!1},$t=class extends ht.Widget.VBox{customUserConditions;#e;#o;#n=null;#i=null;#t={...Z};#r=!1;constructor(t,n=pe){super({useShadowDom:!0}),this.#e=n,this.customUserConditions=Lt.NetworkManager.customUserNetworkConditionsSetting(t),this.customUserConditions.addChangeListener(this.#s,this);let l=this.customUserConditions.get().at(-1)?.key;if(l&&Lt.NetworkManager.keyIsCustomUser(l)){let o=Ve(l);this.#o=o}else this.#o=0;this.performUpdate()}performUpdate(){let t=this.customUserConditions.get(),n=this.#n!==null?this.#u(this.#t):{};this.#e({presets:N.networkPresets,customConditions:t,editingIndex:this.#n,editingValues:this.#t,validationErrors:n,showValidationErrors:this.#r,onAddCustomProfile:()=>this.#a(),onBeginEdit:this.#l.bind(this),onRemoveCustomProfile:this.#h.bind(this),onEditorInput:this.#d.bind(this),onCommitEdit:this.#g.bind(this),onCancelEdit:this.#c.bind(this)},void 0,this.contentElement)}wasShown(){super.wasShown(),this.#s(),this.performUpdate()}#s(){this.#n=null,this.#i=null,this.#t={...Z},this.#r=!1,this.requestUpdate()}#a(){this.#o++;let t=this.customUserConditions.get();this.#n=t.length,this.#i={key:`USER_CUSTOM_SETTING_${this.#o}`,title:()=>"",download:-1,upload:-1,latency:0,packetLoss:0,packetReordering:!1},this.#t={...Z},this.#r=!1,this.requestUpdate()}#l(t){let i=this.customUserConditions.get()[t];i&&(this.#n=t,this.#i=i,this.#t={title:me(i),download:i.download<=0?"":String(i.download/(1e3/8)),upload:i.upload<=0?"":String(i.upload/(1e3/8)),latency:i.latency?String(i.latency):"",packetLoss:i.packetLoss?String(i.packetLoss):"",packetQueueLength:i.packetQueueLength?String(i.packetQueueLength):"",packetReordering:i.packetReordering??!1},this.#r=!1,this.requestUpdate())}#d(t,n){this.#t={...this.#t,[t]:n},this.#r=!0,this.requestUpdate()}#c(){this.#n=null,this.#i=null,this.#t={...Z},this.#r=!1,this.requestUpdate()}#g(){if(this.#n===null||!this.#i)return;let t=this.#u(this.#t);if(Object.keys(t).length>0){this.#r=!0,this.requestUpdate();return}let n=this.#i;n.title=this.#t.title.trim();let i=this.#t.download.trim();n.download=i?parseInt(i,10)*(1e3/8):-1;let r=this.#t.upload.trim();n.upload=r?parseInt(r,10)*(1e3/8):-1;let l=this.#t.latency.trim();n.latency=l?parseInt(l,10):0;let o=this.#t.packetLoss.trim();n.packetLoss=o?parseFloat(o):0;let s=this.#t.packetQueueLength.trim();n.packetQueueLength=s?parseFloat(s):0,n.packetReordering=this.#t.packetReordering;let a=[...this.customUserConditions.get()];this.#n===a.length&&a.push(n),this.#n=null,this.#i=null,this.#t={...Z},this.#r=!1,this.customUserConditions.set(a)}#h(t){let n=[...this.customUserConditions.get()];n.splice(t,1),this.customUserConditions.set(n)}#u(t){let n={},r=t.title.trim();(r.length===0||r.length>49)&&(n.title=c(d.profileNameCharactersLengthMust,{PH1:49}));let l=0,o=1e7,s=t.download.trim(),a=Number(s);(Number.isNaN(a)||a<l||a>o)&&(n.download=c(d.sMustBeANumberBetweenSkbsToSkbs,{PH1:c(d.download),PH2:l,PH3:o}));let u=t.upload.trim(),h=Number(u);(Number.isNaN(h)||h<l||h>o)&&(n.upload=c(d.sMustBeANumberBetweenSkbsToSkbs,{PH1:c(d.upload),PH2:l,PH3:o}));let m=0,k=1e6,F=t.latency.trim(),L=Number(F);(!Number.isInteger(L)||L<m||L>k)&&(n.latency=c(d.latencyMustBeAnIntegerBetweenSms,{PH1:m,PH2:k}));let E=0,z=100,tt=t.packetLoss.trim(),x=Number(tt);(Number.isNaN(x)||x<E||x>z)&&(n.packetLoss=c(d.packetLossMustBeAnIntegerBetweenSpct,{PH1:E,PH2:z}));let we=0,ve=t.packetQueueLength.trim(),It=Number(ve);return(Number.isNaN(It)||It<we)&&(n.packetQueueLength=c(d.packetQueueLengthMustBeAnIntegerGreaterOrEqualToZero)),n}};function de(e){if(e<0)return"";let t=e/(1e3/8);if(t<1e3)return c(d.dskbits,{PH1:t});if(t<1e3*10){let n=(t/1e3).toFixed(1);return c(d.fsmbits,{PH1:n})}return c(d.fsmbits,{PH1:t/1e3|0})}function Re(e){return e<0?"":String(e)+"%"}export{zt as CPUThrottlingSelector,Xt as NetworkPanelIndicator,oe as NetworkThrottlingSelector,_t as ThrottlingManager,jt as ThrottlingPresets,Ce as ThrottlingSettingsTab};
//# sourceMappingURL=mobile_throttling.js.map

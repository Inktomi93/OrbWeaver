var y=Object.defineProperty;var k=(e,t)=>{for(var n in t)y(e,n,{get:t[n],enumerable:!0})};var $={};k($,{createControlForSetting:()=>M,createSettingCheckbox:()=>E,renderControlForSetting:()=>C,renderSettingSelect:()=>v});import"../../../components/settings/settings.js";import*as d from"../../../../core/common/common.js";import*as u from"../../../../core/i18n/i18n.js";import*as R from"../../../../core/platform/platform.js";import{Directives as b,html as a,nothing as l,render as L}from"../../../lit/lit.js";import*as S from"../../../settings/settings.js";import*as g from"../../../visual_logging/visual_logging.js";import*as i from"../../legacy.js";var{createRef:D,ref:w}=b,c={srequiresReload:"*Requires reload",settingsChangedReloadDevTools:"Settings changed. To apply, reload DevTools."},q=u.i18n.registerUIStrings("ui/legacy/components/settings_ui/SettingsUI.ts",c),p=u.i18n.getLocalizedString.bind(void 0,q);function E(e,t,n){let o=i.UIUtils.CheckboxLabel.create(e,void 0,void 0,t.name);return o.name=e,i.UIUtils.bindCheckbox(o,t),n&&i.Tooltip.Tooltip.install(o,n),o}function v(e,t,n,o){let s=S.SettingUIRegistration.resolve(e.descriptor()),f=s.title,I=s.options,h=s.reloadRequired,U=i.ARIAUtils.nextId("labelledControl"),m=D(),x=r=>{let T=r.target;e.set(I[T.selectedIndex].value),h&&(i.InspectorView.InspectorView.instance().displayReloadRequiredWarning(p(c.settingsChangedReloadDevTools)),m.value&&m.value.classList.remove("hidden"))};return a`
    <div class=${b.classMap({"chrome-select-label":!!t})}>
      <p class="settings-select">
        <label for=${U}>
          ${f}
          ${t?a`<p>${t}</p>`:l}
        </label>
        <select
          id=${U}
          aria-label=${f}
          .disabled=${!!n}
          @change=${x}
          jslog=${g.dropDown().track({change:!0}).context(e.name)}
        >
          ${I.map(r=>r.text&&typeof r.value=="string"?a`
                <option
                  value=${r.value}
                  .selected=${e.get()===r.value}
                  jslog=${g.item(R.StringUtilities.toKebabCase(r.value)).track({click:!0})}
                >
                  ${o?.get(r.value)??r.text}
                </option>
              `:l)}
        </select>
      </p>
      ${h?a`
        <p ${w(m)} class="reload-warning hidden" role="alert" aria-live="polite">
          ${p(c.srequiresReload)}
        </p>`:l}
    </div>
  `}var C=function(e,t,n){switch(e.type()){case d.Settings.SettingType.BOOLEAN:return a`<setting-checkbox .data=${{setting:e,disabled:n}} @change=${()=>{S.SettingUIRegistration.maybeResolve(e.descriptor())?.reloadRequired&&i.InspectorView.InspectorView.instance().displayReloadRequiredWarning(p(c.settingsChangedReloadDevTools))}}></setting-checkbox>`;case d.Settings.SettingType.ENUM:return v(e,t,n);default:return console.error("Invalid setting type: "+e.type()),l}},M=function(e,t,n){let o=C(e,t,n);if(o===l)return null;let s=document.createDocumentFragment();return L(o,s),s.firstElementChild};export{$ as SettingsUI};
//# sourceMappingURL=settings_ui.js.map

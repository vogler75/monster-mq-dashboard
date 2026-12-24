// Starting or stopping a connector changes only its enabled state, not the draft settings.
export function renderEnabledState(document, type, label, enabled) {
    document.getElementById(`${type}-enabled`).checked = enabled;
    const badge = document.getElementById(`${type}-status`);
    badge.className = enabled ? 'status-badge status-enabled' : 'status-badge status-disabled';
    badge.textContent = enabled ? 'ENABLED' : 'DISABLED';

    const toggle = document.getElementById(`toggle-${type}-btn`);
    if (toggle) {
        toggle.textContent = `${enabled ? 'Stop' : 'Start'} ${label}`;
        toggle.className = enabled ? 'btn btn-warning' : 'btn btn-success';
    }
}

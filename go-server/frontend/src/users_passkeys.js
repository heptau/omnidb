// @ts-check
/**
 * The passkey line on a user's card in the Manage Users dialog: how many
 * passkeys the user has, the "Require passkey" switch and "Remove all
 * passkeys". Unlike the rest of that dialog these act immediately (they do not
 * wait for Save). Endpoints: go-server/passkeys.go (superuser only).
 */
import { execAjax } from "./ajax_control_bridge.js";
import { t } from "./i18n.js";
import { showConfirm } from "./notification_control.js";

/** @type {{ url: string, expires: string } | null} */
let lastInvite = null;

/**
 * Shows an invitation link with a Copy button. The link is only ever shown
 * here, right after it is made: the server keeps just its hash.
 * @param {HTMLElement} parent
 * @param {string} url
 * @param {string} expires ISO time
 */
function appendInviteLink(parent, url, expires) {
	const row = document.createElement("div");
	row.className = "w-100 mt-2";
	const label = document.createElement("div");
	label.className = "small";
	label.textContent = t("users.invite.link_label", { date: new Date(expires).toLocaleString() });
	const group = document.createElement("div");
	group.className = "input-group input-group-sm";
	const input = document.createElement("input");
	input.type = "text";
	input.readOnly = true;
	input.className = "form-control";
	input.value = url;
	input.addEventListener("focus", () => input.select());
	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "btn btn-sm omnidb__theme__btn--primary";
	copy.textContent = t("users.invite.copy");
	copy.addEventListener("click", () => {
		input.select();
		const done = () => {
			copy.textContent = t("users.invite.copied");
		};
		if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => {});
		else if (document.execCommand("copy")) done();
	});
	group.appendChild(input);
	group.appendChild(copy);
	row.appendChild(label);
	row.appendChild(group);
	parent.appendChild(row);
}

/**
 * "Invite user": makes an account with no usable password and an invitation
 * link, for the new user to create their first passkey with.
 * @param {HTMLElement} container
 * @param {() => void} onCreated reloads the user list
 */
export function renderInviteBox(container, onCreated) {
	container.replaceChildren();
	const group = document.createElement("div");
	group.className = "input-group input-group-sm";
	const input = document.createElement("input");
	input.type = "text";
	input.className = "form-control";
	input.maxLength = 150;
	input.autocomplete = "off";
	input.placeholder = t("users.invite.username_placeholder");
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = "btn omnidb__theme__btn--primary";
	btn.textContent = t("users.invite.button");
	btn.addEventListener("click", () => {
		const username = input.value.trim();
		if (!username) return;
		execAjax("/invite/new_user", JSON.stringify({ username }), (ret) => {
			lastInvite = { url: ret.v_data.url, expires: ret.v_data.expires_at };
			onCreated();
		});
	});
	group.appendChild(input);
	group.appendChild(btn);
	container.appendChild(group);
	if (lastInvite) {
		appendInviteLink(container, lastInvite.url, lastInvite.expires);
		lastInvite = null;
	}
}

/**
 * @param {HTMLElement} card the user's card element
 * @param {number} userId
 * @param {string} username
 */
export function renderUserPasskeys(card, userId, username) {
	const box = document.createElement("div");
	box.className = "mt-2 pt-2 border-top d-flex align-items-center flex-wrap";
	card.appendChild(box);

	const refresh = () =>
		execAjax(
			"/passkey/admin/summary",
			"{}",
			(ret) => {
				const entry = (ret.v_data || []).find((/** @type {any} */ e) => e.user_id === userId);
				if (!entry || !box.isConnected) return;
				box.replaceChildren();

				const count = document.createElement("span");
				count.className = "me-3";
				count.textContent = t("users.passkeys.count", { n: entry.count });
				box.appendChild(count);

				const label = document.createElement("label");
				label.className = "me-3 d-flex align-items-center";
				label.title = t("users.passkeys.require_tooltip");
				const check = document.createElement("input");
				check.type = "checkbox";
				check.className = "form-check-input me-2 mt-0";
				check.checked = entry.required;
				check.addEventListener("change", () =>
					execAjax(
						"/passkey/admin/set_required",
						JSON.stringify({ user_id: userId, required: check.checked }),
						refresh,
						() => refresh(),
						"box",
					),
				);
				label.appendChild(check);
				label.appendChild(document.createTextNode(t("users.passkeys.require")));
				box.appendChild(label);

				const invite = document.createElement("button");
				invite.type = "button";
				invite.className = "btn btn-sm omnidb__theme__btn--primary me-2";
				invite.textContent = t("users.invite.link_button");
				invite.addEventListener("click", () =>
					execAjax(
						"/invite/create",
						JSON.stringify({ user_id: userId }),
						(r) => appendInviteLink(box, r.v_data.url, r.v_data.expires_at),
						null,
						"box",
					),
				);
				box.appendChild(invite);

				if (entry.count > 0) {
					const btn = document.createElement("button");
					btn.type = "button";
					btn.className = "btn btn-sm btn-danger";
					btn.textContent = t("users.passkeys.remove_all");
					btn.addEventListener("click", () =>
						showConfirm(t("users.passkeys.remove_all_confirm", { name: username }), () =>
							execAjax("/passkey/admin/delete_all", JSON.stringify({ user_id: userId }), refresh, null, "box"),
						),
					);
					box.appendChild(btn);
				}

				const note = document.createElement("small");
				note.className = "w-100 mt-1";
				note.style.opacity = ".8";
				note.textContent = t("users.passkeys.immediate");
				box.appendChild(note);
			},
			() => {},
			"box",
			false,
			null,
			() => {},
		);
	refresh();
}

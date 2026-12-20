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

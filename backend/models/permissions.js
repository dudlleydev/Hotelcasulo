'use strict';
/** Perfis: 'admin' acessa tudo (quartos, configurações, usuários, backup). 'staff' (recepção) cuida de reservas e mensagens. */
const STAFF_MODULES = new Set(['reservas', 'mensagens']);
const canAccess = (role, mod) => role === 'admin' || STAFF_MODULES.has(mod);
module.exports = { STAFF_MODULES, canAccess };

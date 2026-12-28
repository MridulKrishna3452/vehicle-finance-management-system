// Unit tests for the central validators in src/shared/validate.ts (used by every form and by the backend).
import { build } from 'esbuild'
import assert from 'node:assert/strict'
await build({ entryPoints: ['src/shared/validate.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'scripts/.t/validate.mjs', logLevel: 'silent' })
const V = await import('./.t/validate.mjs')
const { validateMobileNumber: mob, validatePersonName: name, validatePinCode: pin, validateEmail: email, validateAadhaar: aad, typingProblem, finalProblem } = V

let n = 0
const ok = (t) => console.log('  ok', ++n, t)
const accept = (fn, v, o) => assert.equal(fn(v, o), null, `expected accept: ${JSON.stringify(v)}`)
const reject = (fn, v, re, o) => { const m = fn(v, o); assert.ok(m, `expected reject: ${JSON.stringify(v)}`); if (re) assert.match(m, re) }
// a paste is checked as the text the field would hold afterwards, with the partial (typing) rule
const pasteBlocked = (rule, before, pasted) => assert.ok(typingProblem(rule, before + pasted), `paste should be refused: ${pasted}`)
const pasteAllowed = (rule, before, pasted) => assert.equal(typingProblem(rule, before + pasted), null, `paste should be allowed: ${pasted}`)

console.log('validators')
// ---------- mobile ----------
accept(mob, '9876543210'); ok('mobile: valid 10-digit number')
reject(mob, '987654321', /valid 10-digit mobile number/); ok('mobile: 9 digits rejected')
reject(mob, '98765432101', /more than 10 digits/); ok('mobile: 11 digits rejected')
reject(mob, '98765abc10', /only digits/); ok('mobile: letters rejected')
reject(mob, '98765@3210', /only digits/); reject(mob, '+919876543210', /only digits/); reject(mob, '98765-43210', /only digits/); ok('mobile: special characters rejected')
reject(mob, '98765 43210', /only digits/); reject(mob, ' 9876543210'); ok('mobile: spaces rejected')
pasteBlocked('mobile', '', '98765abc10'); pasteBlocked('mobile', '98765', '432101'); pasteBlocked('mobile', '', '98765 43210'); pasteAllowed('mobile', '98765', '43210'); pasteAllowed('mobile', '', '987')
ok('mobile: pasted invalid / too-long content refused; valid partial paste allowed')
accept(mob, ''); reject(mob, '', /is required/, { required: true }); ok('mobile: empty optional accepted, empty required rejected')
assert.match(mob('123', { label: 'Agent mobile' }), /^Agent mobile: /); ok('mobile: message names the field')

// ---------- person names ----------
accept(name, 'Rahul'); ok('name: single word')
accept(name, 'Mridul Krishna'); accept(name, 'Rahul Kumar'); accept(name, 'Anjali Sharma'); accept(name, '  Anjali   Sharma '); ok('name: multi-word (extra spaces tidied)')
reject(name, 'Mridul123', /alphabetic characters and spaces/); reject(name, '123'); ok('name: numbers rejected')
reject(name, 'Rahul@Kumar'); reject(name, 'Ajay#Kumar'); reject(name, 'A.P Gopinath'); reject(name, "O'Neil"); reject(name, 'Ravi-Kumar'); ok('name: special characters rejected')
accept(name, 'राहुल कुमार'); accept(name, 'അനിൽ കുമാർ'); accept(name, 'முருகன்'); accept(name, 'ಅನಿಲ್'); accept(name, 'José Müller'); ok('name: Unicode letters (Hindi, Malayalam, Tamil, Kannada, accented) accepted')
accept(name, ''); accept(name, '   '); reject(name, '', /is required/, { required: true }); ok('name: empty optional accepted, empty required rejected')
assert.ok(typingProblem('name', 'Rahul1')); assert.equal(typingProblem('name', 'Rahul '), null); pasteBlocked('name', 'Rahul ', 'K@'); ok('name: typing / paste checks')

// ---------- PIN codes ----------
accept(pin, '691001'); accept(pin, '110001'); ok('pin: valid 6 digits')
reject(pin, '69100', /exactly 6 digits/); ok('pin: 5 digits rejected')
reject(pin, '6910012', /more than 6 digits/); ok('pin: 7 digits rejected')
reject(pin, '69AB01', /only digits/); ok('pin: letters rejected')
reject(pin, '691@01', /only digits/); reject(pin, '691 001', /only digits/); ok('pin: special characters and spaces rejected')
accept(pin, ''); reject(pin, '', /is required/, { required: true }); ok('pin: empty optional accepted')
pasteBlocked('pin', '6910', '012'); pasteAllowed('pin', '69', '1001'); ok('pin: paste beyond 6 digits refused')

// ---------- email ----------
accept(email, 'person@gmail.com'); accept(email, 'name@yahoo.com'); ok('email: standard')
accept(email, 'user@mail.example.co.in'); accept(email, 'a@sub.domain.org'); ok('email: subdomain')
accept(email, 'user.name@gmail.com'); accept(email, 'first.last+tag@company.in'); accept(email, 'user_name-1@my-domain.com'); accept(email, 'x%y@d.io'); ok('email: valid dots and symbols')
reject(email, 'person.com', /valid email address/); reject(email, 'persongmail.com'); ok('email: missing @ rejected')
reject(email, 'person@'); reject(email, 'person@gmail'); reject(email, 'person@.com'); reject(email, 'person@gmail.'); ok('email: missing / incomplete domain rejected')
reject(email, '@gmail.com'); reject(email, 'a..b@gmail.com'); reject(email, '.ab@gmail.com'); reject(email, 'a@b@gmail.com'); reject(email, 'per son@gmail.com'); ok('email: incomplete / malformed rejected')
accept(email, ''); reject(email, '', /is required/, { required: true }); ok('email: empty optional accepted')
assert.ok(typingProblem('email', 'a b')); ok('email: spaces refused while typing')

// ---------- Aadhaar (number never echoed) ----------
accept(aad, '123456789012'); reject(aad, '12345678901'); reject(aad, '1234 5678 9012')
for (const v of ['12345678901', '1234567890123', '12345678901a']) assert.ok(!aad(v).includes(v.replace(/\D/g, '').slice(0, 8)))
ok('aadhaar: 12 digits, message never contains the number')

// ---------- dispatcher ----------
assert.equal(finalProblem('mobile', '9876543210'), null); assert.ok(finalProblem('pin', '1')); assert.ok(finalProblem('name', '', 'X', true)); assert.equal(finalProblem('email', undefined), null)
ok('finalProblem routes each rule to its validator')
console.log(`\nVALIDATORS: ALL ${n} PASSED`)

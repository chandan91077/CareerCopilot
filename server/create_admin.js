// Compatibility entry point. The server grants owner permissions to a single
// existing account by immutable ID. This check never creates or changes users.
const mongoose = require('mongoose');
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

async function checkOwner() {
  const id = process.env.ADMIN_OWNER_ID?.trim();
  if (!id || !/^[a-f0-9]{24}$/i.test(id) || !process.env.MONGO_URI) {
    throw new Error('Set MONGO_URI and ADMIN_OWNER_ID to check the existing owner account.');
  }
  await mongoose.connect(process.env.MONGO_URI);
  const user = await mongoose.connection.collection('users').findOne(
    { _id: new mongoose.Types.ObjectId(id) }, { projection: { suspended: 1, archived: 1 } });
  if (!user || user.suspended || user.archived) throw new Error('The configured owner must be an existing active account.');
  console.log('Owner account found. Restart the backend and sign in again.');
}

checkOwner().catch(() => {
  console.error('Could not validate owner. Check MONGO_URI and ADMIN_OWNER_ID against an active account.');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());

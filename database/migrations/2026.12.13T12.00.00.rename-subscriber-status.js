'use strict'

/**
 * Strapi's admin blanks any field called `status`, so a subscriber could not be
 * edited there. Renaming the column keeps each subscriber's state.
 */
module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('subscribers'))) return
    if (!(await knex.schema.hasColumn('subscribers', 'status'))) return
    if (await knex.schema.hasColumn('subscribers', 'subscription_status'))
      return

    await knex.schema.alterTable('subscribers', (table) => {
      table.renameColumn('status', 'subscription_status')
    })
  },
}

const cds = require('@sap/cds')

module.exports = class CatalogService extends cds.ApplicationService {
    async init() {
        const {Books, Orders} = this.entities

        this.on('submitOrder', async req => {
            const {bookID,amount} = req.data

            const book = await SELECT.one.from(Books).where({ID:bookID})
            if(!book)               return req.error(404,'book does not exist')
            if(book.stock == null)  return req.error(500,'Inventory exception')
            if(book.stock < amount) return req.error(409,`Low stock, currently: ${book.stock}`)
            
            await UPDATE(Books).set({stock:book.stock - amount}).where({ID:bookID})

            const orderID = cds.utils.uuid();
            await INSERT.into(Orders).entries({
                ID:orderID,
                book_ID:bookID,
                amount,
                status:'pending',
                customer:req.user.id
            })

            return {message:`Order placed successfully! <${req.user.id}>  ${amount}`}
        })

        return super.init()
    }
}
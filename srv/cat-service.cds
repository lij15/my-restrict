using { my.restrict as db } from '../db/schema';

service CatalogService @(requires: 'authenticated-user') {

    @restrict:[
        {grant:'READ',to:'any'},
        {grant:'WRITE',to:['manager','admin']},
        {grant:'DELETE',to:'admin'}
    ]
    entity Books as projection on db.Books;

    @restrict:[
        {grant:'*',to:['manager','admin']},
        {grant:'*',to:'customer',where:'customer = $user'}
    ]
    entity Orders as projection on db.Orders;

    action submitOrder(bookID:UUID,amount:Integer)
        returns {message:String;}
}
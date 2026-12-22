const mongoose = require('mongoose');
const orderModel = require('../models/orderModel');
const productModel = require('../models/productModel');

const MAX_LINES = 50;

const fail = (res, status, message) => res.status(status).json({ success: false, message });

//Create Order - /api/v1/order
exports.createOrder = async (req, res) => {
    const body = req.body;
    if (!Array.isArray(body) || body.length === 0 || body.length > MAX_LINES) {
        return fail(res, 400, 'Cart is empty or invalid');
    }

    // Only the product id and quantity are taken from the client
    const quantities = new Map();
    for (const item of body) {
        const id = item?.product?._id;
        const qty = item?.qty;
        if (typeof id !== 'string' || !mongoose.isValidObjectId(id) || !Number.isInteger(qty) || qty < 1) {
            return fail(res, 400, 'Invalid cart item');
        }
        const key = id.toLowerCase();
        quantities.set(key, (quantities.get(key) || 0) + qty);
    }

    const reserved = [];
    const releaseStock = () => Promise.all(reserved.map(({ id, qty }) =>
        productModel.updateOne({ _id: id }, { $inc: { stock: qty } })
    ));

    try {
        const cartItems = [];
        for (const [id, qty] of quantities) {
            // Check and decrement in one atomic operation, so stock cannot go below zero
            const product = await productModel.findOneAndUpdate(
                { _id: id, stock: { $gte: qty } },
                { $inc: { stock: -qty } },
                { new: true }
            );
            if (!product) {
                await releaseStock();
                return fail(res, 409, 'Product is unavailable or out of stock');
            }
            reserved.push({ id, qty });
            cartItems.push({ product: product.toObject(), qty });
        }

        // Total is calculated from database prices
        const amount = cartItems.reduce((acc, item) => acc + item.product.price * item.qty, 0).toFixed(2);
        const order = await orderModel.create({ cartItems, amount, status: 'pending', createdAt: new Date() });

        res.json({ success: true, order });
    } catch (error) {
        console.error('Order failed:', error.message);
        await releaseStock().catch((e) => console.error('Stock release failed:', e.message));
        fail(res, 500, 'Unable to place order');
    }
}

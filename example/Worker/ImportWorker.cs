using Orbit.Core;

namespace Orbit.Worker;

public sealed class ImportWorker(OrderService orders)
{
    public async Task ImportAsync(IEnumerable<Invoice> invoices)
    {
        foreach (var invoice in invoices)
            await orders.PlaceAsync(invoice.CustomerId, invoice.Amount);
    }
}

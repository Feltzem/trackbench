// Loose local stand-in for type-checking without the real package.
declare namespace powerbi {
  type DataView = any;
  namespace visuals { type FormattingModel = any; }
  namespace extensibility {
    type ISelectionManager = any;
    namespace visual { type VisualConstructorOptions = any; type VisualUpdateOptions = any; interface IVisual { update(o: any): void } type IVisualHost = any; }
  }
}
export default powerbi;

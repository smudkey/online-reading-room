import math

def validated_preferences(value,strict=True):
    """Reject new invalid values; ignore corrupt legacy settings on reads."""
    if not isinstance(value,dict):
        if strict:raise ValueError('阅读设置格式无效')
        return {}
    result={}
    for key,item in value.items():
        if key in ['tapToTurn','swipeToTurn','pdfCrop']:valid=type(item) is bool
        elif key=='theme':valid=item in ['light','warm','dark']
        elif key=='font':valid=item in ['serif','sans']
        elif key=='readingColumns':valid=type(item) is int and item in [1,2]
        elif key=='pdfFit':valid=item in ['auto','page','width']
        elif key in ('pdfSpread','pdfTextSpread'):valid=item in ['auto','single','double']
        elif key=='textWidthMode':valid=item in ['auto','fixed','fill']
        elif key=='epubTypography':valid=item in ['publisher','custom']
        elif key=='epubSpread':valid=item in ['auto','single','double']
        elif key=='epubWidth':valid=item in ['auto','compact','fill']
        elif key in ['fontSize','margin','textWidth','idle','lineHeight']:
            low,high={'fontSize':(12,48),'margin':(16,80),'textWidth':(480,1600),'idle':(2,30),'lineHeight':(1.3,2.4)}[key]
            valid=type(item) in [int,float] and math.isfinite(item) and low<=item<=high and (key=='lineHeight' or int(item)==item)
        else:valid=False
        if valid:result[key]=item
        elif strict:raise ValueError('阅读设置无效，请使用界面提供的字号、间距和选项')
    return result
